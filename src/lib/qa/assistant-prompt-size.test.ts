// Сторож размера: 24.10 прод падал с «prompt is too long» — справочник целиком (505 тыс.
// знаков) стоял в системном промпте, окно Haiku 4.5 — 200 тыс. токенов.
import { describe, expect, it } from "vitest";
import { systemPrompt } from "@/lib/assistant/prompt";
import { toolsForUser } from "@/lib/assistant/tools";
import { catalogText, closedModulesFor, datasetsFor } from "@/lib/assistant/datasets";

const CHARS_PER_TOKEN = 2.2; // замер 24.10: 2,32 у Haiku 4.5 на русском тексте
const LIMIT_TOKENS = 60_000;

describe("размер промпта ассистента", () => {
  it("полный режим с каталогом и всеми инструментами ≤ 60 000 токенов", () => {
    const prompt = systemPrompt({ mode: "full", locale: "ru", orgName: "X", userName: "Y", today: "2026-10-24",
      dataCatalog: catalogText(datasetsFor({}, true), closedModulesFor({}, true)), toolNames: toolsForUser({}, true).map((t) => t.name) });
    const tools = JSON.stringify(toolsForUser({}, true).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })));
    const est = Math.round((prompt.length + tools.length) / CHARS_PER_TOKEN);
    expect(est, `промпт ${prompt.length} зн., инструменты ${tools.length} зн. ≈ ${est} токенов; окно Haiku 200 000, лимит ${LIMIT_TOKENS}`).toBeLessThanOrEqual(LIMIT_TOKENS);
  });
});
