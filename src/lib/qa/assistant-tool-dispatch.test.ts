// Сторож: маршрут чата исполняет только инструменты, которые сам предложил модели.
//
// Граница согласия (272, Apple 5.1.2(i)) в режиме «guide» — это набор инструментов:
// модели дан один guide_lookup. Но модель может назвать любое имя в tool_use, и без
// проверки на сервере `executeReadTool("run_query", …)` прочитал бы данные фирмы
// человеку без согласия. Поэтому `toolOffered(` обязан стоять до первого исполнения.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTE = resolve(import.meta.dirname, "..", "..", "app", "api", "assistant", "route.ts");
const stripComments = (src: string) => src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");

describe("чат ассистента: исполнение только предложенных инструментов", () => {
  const src = stripComments(readFileSync(ROUTE, "utf8"));
  const guard = src.indexOf("toolOffered(");

  for (const call of ["executeReadTool(", "buildProposal("]) {
    it(`toolOffered( стоит до ${call}`, () => {
      const at = src.indexOf(call);
      expect(at, `в route.ts нет ${call}`).toBeGreaterThan(-1);
      expect(
        guard > -1 && guard < at,
        `В src/app/api/assistant/route.ts проверка toolOffered( должна стоять до ${call}: ` +
          "в режиме без согласия данные фирмы не должны уйти провайдеру, даже если модель " +
          "назовёт инструмент, которого ей не предлагали.",
      ).toBe(true);
    });
  }
});
