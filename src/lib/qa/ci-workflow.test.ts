// Сторож CI (/qa 08.10, C6): с v0.61.0 `next build` на раннере GitHub падал по
// памяти в проверке типов и упирался в timeout-minutes 15 — красный статус на
// каждом push, который ничего не говорил о коде. Сборке нужна широкая куча Node и
// запас по времени; правка ci.yml, которая их потеряет, вернёт ложный красный.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");

describe(".github/workflows/ci.yml", () => {
  it("шаг сборки — с NODE_OPTIONS --max-old-space-size не меньше 6144", () => {
    const step = ci.slice(ci.indexOf("- run: npm run build"));
    const m = step.match(/^\s*- run: npm run build\n\s+env:\n\s+NODE_OPTIONS: --max-old-space-size=(\d+)/);
    expect(m, "у шага npm run build нет NODE_OPTIONS").not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(6144);
  });
  it("timeout-minutes задания — не меньше 25", () => {
    const m = ci.match(/timeout-minutes:\s*(\d+)/);
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(25);
  });
});
