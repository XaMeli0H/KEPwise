// Сторож: клиент Claude создаётся только в src/lib/ai/client.ts.
//
// Переключение на Claude в Amazon Bedrock (ЕС, резидентность данных по DSGVO)
// держится на том, что каждый вызов модели идёт через createAiClient. Один
// `new Anthropic(` в обход фабрики — и данные этого экрана молча уходят мимо
// ЕС, ни сборка, ни тесты этого не заметят. Также сюда не пускаем прямой
// импорт Bedrock-клиента.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FACTORY = "src/lib/ai/client.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe("клиент Claude — только через фабрику", () => {
  it("new Anthropic( и Bedrock-клиенты не создаются вне src/lib/ai/client.ts", () => {
    const bad: string[] = [];
    for (const file of walk("src")) {
      const rel = file.replace(/^.*?src\//, "src/");
      if (rel === FACTORY) continue;
      const src = readFileSync(file, "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
      if (/new\s+Anthropic\s*\(|new\s+AnthropicBedrock\w*\s*\(|@anthropic-ai\/bedrock-sdk/.test(src)) {
        bad.push(rel);
      }
    }
    expect(
      bad,
      "Клиент Claude создан в обход createAiClient (src/lib/ai/client.ts) — в режиме bedrock данные уйдут мимо ЕС. Возьми createAiClient + aiModelId.",
    ).toEqual([]);
  });
});
