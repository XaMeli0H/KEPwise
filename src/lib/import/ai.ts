// src/lib/import/ai.ts — ask Claude to classify and structure raw file content.
import Anthropic from "@anthropic-ai/sdk";
import { getOrgSecret, orgSecretConfigured } from "@/lib/platform/secrets";
import type { ExtractedContent } from "./extract";
import type { AnalyzeResult, VehicleCandidate, FuelCandidate } from "./schema";
import type { VehicleClass } from "@/types/database";

const MODEL = process.env.IMPORT_MODEL || "claude-sonnet-4-6";

/** Ключ ищется по цепочке: ключ организации → кабинет владельца → env. */
export async function importConfigured(organizationId: string): Promise<boolean> {
  return orgSecretConfigured(organizationId, "ANTHROPIC_API_KEY");
}

const TOOL: Anthropic.Tool = {
  name: "report_data",
  description:
    "Report the structured fleet data extracted from the uploaded file. " +
    "Fill only the array matching the detected entity; leave the other empty.",
  input_schema: {
    type: "object",
    properties: {
      entity: { type: "string", enum: ["vehicles", "fuel", "unknown"] },
      confidence: { type: "number", description: "0..1 confidence in the classification" },
      notes: { type: "string", description: "Short note about assumptions or problems" },
      vehicles: {
        type: "array",
        items: {
          type: "object",
          properties: {
            fleet_number: { type: "string", description: "Internal/yard number" },
            plate_number: { type: "string", description: "License plate" },
            vin: { type: "string" },
            make: { type: "string" },
            model: { type: "string" },
            vehicle_class: { type: "string", enum: ["N1", "N2", "N3", "M1", "other"] },
            year: { type: "integer" },
            current_odometer: { type: "number" },
          },
        },
      },
      fuel: {
        type: "array",
        items: {
          type: "object",
          properties: {
            vehicle_ref: { type: "string", description: "Plate or fleet number to match a vehicle" },
            period_month: { type: "string", description: "Month as YYYY-MM" },
            odometer: { type: "number" },
            liters: { type: "number" },
          },
        },
      },
    },
    required: ["entity", "vehicles", "fuel"],
  },
};

const SYSTEM = `You ingest messy fleet/logistics files for a German delivery company and map them to two target entities:
- "vehicles": fleet_number, plate_number, vin, make, model, vehicle_class (EU class N1/N2/N3/M1; vans/light ≤3.5t are usually N1), year, current_odometer (km).
- "fuel": monthly per-vehicle records — vehicle_ref (plate or fleet number), period_month (YYYY-MM), odometer (km), liters.

Rules:
- Decide which single entity the file represents and set "entity".
- Map columns intelligently regardless of header language (German/Russian/Romanian/English/Turkish/Polish) or order.
- Normalize: numbers as plain numbers (strip units, handle , or . decimals), months to YYYY-MM, plates uppercased without spaces.
- Skip header/total/empty rows. Never invent values — omit unknown fields.
- Put rows only in the matching array; leave the other empty. Always call report_data.`;

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number") return String(v);
  return undefined;
}

const CLASSES: VehicleClass[] = ["N1", "N2", "N3", "M1", "other"];
function vclass(v: unknown): VehicleClass | undefined {
  const s = str(v)?.toUpperCase();
  return s && (CLASSES as string[]).includes(s) ? (s as VehicleClass) : undefined;
}

function normalize(raw: Record<string, unknown>): AnalyzeResult {
  const entity =
    raw.entity === "vehicles" || raw.entity === "fuel" ? raw.entity : "unknown";

  const vehicles: VehicleCandidate[] = Array.isArray(raw.vehicles)
    ? (raw.vehicles as Record<string, unknown>[]).map((r) => ({
        fleet_number: str(r.fleet_number),
        plate_number: str(r.plate_number)?.toUpperCase().replace(/\s+/g, ""),
        vin: str(r.vin),
        make: str(r.make),
        model: str(r.model),
        vehicle_class: vclass(r.vehicle_class),
        year: num(r.year),
        current_odometer: num(r.current_odometer),
      }))
    : [];

  const fuel: FuelCandidate[] = Array.isArray(raw.fuel)
    ? (raw.fuel as Record<string, unknown>[]).map((r) => ({
        vehicle_ref: str(r.vehicle_ref)?.toUpperCase().replace(/\s+/g, ""),
        period_month: str(r.period_month)?.slice(0, 7),
        odometer: num(r.odometer),
        liters: num(r.liters),
      }))
    : [];

  return {
    entity,
    confidence: typeof raw.confidence === "number" ? raw.confidence : 0,
    notes: str(raw.notes) ?? "",
    vehicles,
    fuel,
  };
}

export async function analyze(
  content: ExtractedContent,
  organizationId: string,
): Promise<AnalyzeResult> {
  const apiKey = await getOrgSecret(organizationId, "ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
  const client = new Anthropic({ apiKey }); // ключ орги → кабинет → env

  const userContent: Anthropic.ContentBlockParam[] =
    content.kind === "pdf"
      ? [
          {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: content.base64 },
          },
          { type: "text", text: "Extract the data and call report_data." },
        ]
      : [{ type: "text", text: content.text }];

  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 8000,
    system: SYSTEM,
    tools: [TOOL],
    tool_choice: { type: "tool", name: "report_data" },
    messages: [{ role: "user", content: userContent }],
  });

  const block = msg.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error("Model did not return structured data");
  }
  return normalize(block.input as Record<string, unknown>);
}
