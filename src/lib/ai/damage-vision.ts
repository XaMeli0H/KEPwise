// Vision-анализ фото повреждения фургона: Claude предлагает метки
// (вид / зона / тип / точка) строго структурированным tool-вызовом.
// Образец интеграции: src/lib/import/ai.ts. Fail-soft: вызывающий код обязан
// переживать отсутствие ключа (damageAiConfigured) и любые ошибки.

import Anthropic from "@anthropic-ai/sdk";
import { sketchForView } from "@/components/fleet/van-sketch/paths";
import { getOrgSecret, orgSecretConfigured } from "@/lib/platform/secrets";
import type { VehicleView } from "@/types/vehicle-inspection";
import {
  normalizeAiMarks,
  MAX_AI_MARKS,
  type AiAnalysisResult,
} from "./damage-vision-normalize";

const MODEL = process.env.DAMAGE_MODEL || "claude-opus-4-8";

/** Ключ ищется по цепочке: ключ организации → кабинет владельца → env. */
export async function damageAiConfigured(organizationId: string): Promise<boolean> {
  return orgSecretConfigured(organizationId, "ANTHROPIC_API_KEY");
}

const VIEWS: VehicleView[] = ["front", "rear", "left", "right", "top"];

// Списки зон и размеры viewBox генерируются из единого источника (VAN_SKETCH),
// чтобы промпт не расходился со схемой при её изменении.
function viewCatalog(): string {
  return VIEWS.map((view) => {
    const { data } = sketchForView(view);
    const [, , w, h] = data.viewBox.split(/\s+/);
    const zones = data.panels.map((p) => p.id).join(", ");
    return `- view "${view}" (viewBox ${w}x${h}): zones [${zones}]`;
  }).join("\n");
}

const TOOL: Anthropic.Tool = {
  name: "report_damage_marks",
  description:
    "Report vehicle damage visible in the photo as structured marks on the van sketch. " +
    "Use exact zone ids from the catalog for the chosen view.",
  input_schema: {
    type: "object",
    properties: {
      marks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            view: { type: "string", enum: VIEWS },
            zone_id: {
              type: "string",
              description: "Exact zone id from the catalog for the chosen view",
            },
            damage_type: {
              type: "string",
              enum: ["scratch", "dent", "chip", "glass_crack", "rust", "other"],
            },
            severity: {
              type: "string",
              enum: ["light", "medium", "severe"],
            },
            point: {
              type: "object",
              properties: { x: { type: "number" }, y: { type: "number" } },
              required: ["x", "y"],
              description:
                "Approximate damage location in the chosen view's viewBox coordinates",
            },
            confidence: {
              type: "number",
              description: "0..1 confidence this damage is real and located correctly",
            },
          },
          required: ["view", "zone_id", "damage_type", "point"],
        },
      },
      no_damage_visible: {
        type: "boolean",
        description: "true when the photo shows no vehicle damage",
      },
    },
    required: ["marks", "no_damage_visible"],
  },
};

function systemPrompt(): string {
  return `You analyze a photo of a delivery van (Mercedes Sprinter class) taken by a driver to document body damage.

Van sketch catalog (allowed views, viewBox sizes, allowed zone ids per view):
${viewCatalog()}

Rules:
- Identify each DISTINCT visible damage on the van body and report one mark per damage (at most ${MAX_AI_MARKS}).
- For each mark pick the single best matching view and a zone_id EXACTLY from that view's list.
- point = approximate damage location in that view's viewBox coordinates (x right, y down). The point MUST lie inside the chosen zone's area on the sketch. The sliding door exists only on the right side.
- Never invent damage: dirt, rain drops, reflections and shadows are NOT damage. When unsure, lower confidence or omit the mark.
- If the photo does not show a vehicle or shows no damage, set no_damage_visible=true and marks=[].
- Always call report_damage_marks. No prose.`;
}

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Анализ JPEG-фото повреждения. viewHint — вид, открытый у водителя в мастере
 * (подсказка, не ограничение: модель может выбрать другой вид).
 */
export async function analyzeDamagePhoto(
  organizationId: string,
  jpeg: Buffer,
  viewHint?: VehicleView,
): Promise<AiAnalysisResult & { tokens: AiTokenUsage }> {
  const apiKey = await getOrgSecret(organizationId, "ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
  const client = new Anthropic({ apiKey }); // ключ орги → кабинет → env

  const content: Anthropic.ContentBlockParam[] = [
    {
      type: "image",
      source: {
        type: "base64",
        media_type: "image/jpeg",
        data: jpeg.toString("base64"),
      },
    },
    {
      type: "text",
      text:
        (viewHint && VIEWS.includes(viewHint)
          ? `The driver is currently on the "${viewHint}" view of the sketch. `
          : "") + "Analyze the photo and call report_damage_marks.",
    },
  ];

  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    system: systemPrompt(),
    tools: [TOOL],
    tool_choice: { type: "tool", name: "report_damage_marks" },
    messages: [{ role: "user", content }],
  });

  const block = msg.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error("Model did not return structured damage marks");
  }
  return {
    ...normalizeAiMarks(block.input),
    tokens: {
      inputTokens: msg.usage?.input_tokens ?? 0,
      outputTokens: msg.usage?.output_tokens ?? 0,
    },
  };
}
