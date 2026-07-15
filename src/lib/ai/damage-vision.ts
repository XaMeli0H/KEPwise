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

import { getFeatureModel } from "@/lib/ai/feature-models";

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
            box: {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                w: { type: "number" },
                h: { type: "number" },
              },
              required: ["x", "y", "w", "h"],
              description:
                "Tight bounding box of the damaged AREA in viewBox coordinates (preferred over a bare point when the damage has visible extent)",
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
- LEFT vs RIGHT side (critical, do not guess). PRIMARY cue for these vans: a large sliding cargo door in the side wall means it is the RIGHT side; NO sliding door means the LEFT (driver, EU) side. Secondary cue: on the LEFT side the nose/cab points to the LEFT of the frame, on the RIGHT side — to the RIGHT. The fuel filler is on the left side. If the photo doesn't show enough to be sure, pick the more likely side but lower confidence.
- point = approximate damage location in that view's viewBox coordinates (x right, y down). The point MUST lie inside the chosen zone's area on the sketch.
- box = tight bounding box of the damaged area in the same coordinates — provide it whenever the damage has visible extent (scratch along a door, large dent); it will be drawn as an outline.
- Never invent damage: dirt, rain drops, reflections and shadows are NOT damage. When unsure, lower confidence or omit the mark.
- If the photo does not show a vehicle or shows no damage, set no_damage_visible=true and marks=[].
- Always call report_damage_marks. No prose.`;
}

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/**
 * Анализ фото повреждения (1–3 JPEG одного и того же повреждения/машины:
 * общий план даёт позицию, крупный — тип/серьёзность). viewHint — вид,
 * открытый у водителя в мастере (подсказка, не ограничение).
 */
export async function analyzeDamagePhoto(
  organizationId: string,
  jpegs: Buffer[],
  viewHint?: VehicleView,
): Promise<AiAnalysisResult & { tokens: AiTokenUsage; model: string }> {
  const apiKey = await getOrgSecret(organizationId, "ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
  const client = new Anthropic({ apiKey }); // ключ орги → кабинет → env

  const content: Anthropic.ContentBlockParam[] = [
    ...jpegs.map(
      (jpeg): Anthropic.ContentBlockParam => ({
        type: "image",
        source: {
          type: "base64",
          media_type: "image/jpeg",
          data: jpeg.toString("base64"),
        },
      }),
    ),
    {
      type: "text",
      text:
        (jpegs.length > 1
          ? "The photos show the SAME vehicle/damage: wide shots give the location on the vehicle, close-ups give the damage type and severity — combine them. "
          : "") +
        (viewHint && VIEWS.includes(viewHint)
          ? `The driver is currently on the "${viewHint}" view of the sketch. `
          : "") +
        "Analyze the photo(s) and call report_damage_marks.",
    },
  ];

  const model = await getFeatureModel("damage");
  const msg = await client.messages.create({
    model,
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
    model,
    tokens: {
      inputTokens: msg.usage?.input_tokens ?? 0,
      outputTokens: msg.usage?.output_tokens ?? 0,
      cacheReadTokens: msg.usage?.cache_read_input_tokens ?? 0,
      cacheCreationTokens: msg.usage?.cache_creation_input_tokens ?? 0,
    },
  };
}
