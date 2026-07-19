// Персональные подсказки welcome-экрана ассистента: Haiku генерирует 3 коротких
// вопроса из компактной сводки реальных данных пользователя (права, автопарк,
// отпуска, жалобы, его туры/машина). Кэш — на клиенте (localStorage, на день),
// поэтому генерация редкая и копеечная. Ничего не пишет в БД.
import Anthropic from "@anthropic-ai/sdk";
import { getOrgSecret } from "@/lib/platform/secrets";
import type { Locale } from "@/lib/i18n/messages";

// Подсказки — декоративная функция: всегда самая дешёвая модель, без настройки
// владельца (в отличие от chat/damage/complaint в platform_ai_models).
const MODEL = "claude-haiku-4-5";

// Явное имя языка для промпта: голый код ("ru") Haiku иногда игнорирует и
// подмешивает немецкий из фактов (названия машин и туров в JSON — немецкие).
const LANGUAGE_NAMES: Record<Locale, string> = {
  de: "German",
  ru: "Russian",
  ro: "Romanian",
  en: "English",
  tr: "Turkish",
  pl: "Polish",
};

const TOOL: Anthropic.Tool = {
  name: "report_suggestions",
  description: "Report exactly 3 short suggested questions for the assistant welcome screen.",
  input_schema: {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        items: { type: "string" },
        minItems: 3,
        maxItems: 3,
        description:
          "3 short questions/commands (max ~45 chars each) the user is likely to ask right now",
      },
    },
    required: ["suggestions"],
  },
};

export type SuggestionFacts = {
  userName: string | null;
  modules: string[];
  fleet?: { total: number; inRepair: number; serviceSoon: { fleetNumber: string; km: number }[] };
  onVacationToday?: number;
  openComplaints?: number;
  me?: {
    isDriver: boolean;
    isFlex: boolean;
    vehicleFleetNumber: string | null;
    tourNumbers: string[];
  };
};

export async function generateSuggestions(
  organizationId: string,
  facts: SuggestionFacts,
  locale: Locale,
): Promise<{
  suggestions: string[];
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  model: string;
}> {
  const apiKey = await getOrgSecret(organizationId, "ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("not_configured");
  const anthropic = new Anthropic({ apiKey });

  const res = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 300,
    tools: [TOOL],
    tool_choice: { type: "tool", name: TOOL.name },
    messages: [
      {
        role: "user",
        content:
          "You write welcome-screen suggestions for KEPwise, a fleet/logistics assistant. " +
          "It can answer questions and draft records about: fleet vehicles (status, service, damages), " +
          "employees and vacations, complaints/claims, fuel, tours (routes) and driver↔tour assignment. " +
          `Facts about the current user and their org (JSON): ${JSON.stringify(facts)}. ` +
          "Propose exactly 3 short, concrete questions/commands this user would plausibly tap right now. " +
          "Prefer what the facts make urgent (service due, open complaints, vacations); only suggest topics " +
          "within the user's modules. No greetings, no numbering, each max ~45 characters. " +
          `LANGUAGE RULE: all 3 suggestions MUST be entirely in ${LANGUAGE_NAMES[locale]} — every word, ` +
          "no mixing, even though the facts JSON contains German labels.",
      },
    ],
  });

  const toolUse = res.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === TOOL.name,
  );
  const raw = (toolUse?.input as { suggestions?: unknown })?.suggestions;
  const suggestions = (Array.isArray(raw) ? raw : [])
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .map((s) => s.trim().slice(0, 60))
    .slice(0, 3);
  if (suggestions.length < 3) throw new Error("bad_suggestions");
  return {
    suggestions,
    model: MODEL,
    tokens: {
      input: res.usage.input_tokens,
      output: res.usage.output_tokens,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
    },
  };
}
