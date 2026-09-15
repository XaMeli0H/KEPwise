import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * «Плюс N месяцев» без зажима конца месяца перескакивает короткий месяц:
 * 31.08 + 6 месяцев = 03.03 вместо 28.02, и срок молча уезжает на дни.
 *
 * Зажим в проекте уже есть — `addMonthsClamped` (src/lib/marktzugang/nachweise.ts)
 * и `src/lib/inspection/calc.ts`. 14.09 регламент обслуживания написал третью
 * реализацию без зажима, а отпуск — четвёртую (qa/lessons.md, 14.09). Сторож не
 * даёт появиться пятой: сырой `setUTCMonth` / `setMonth` разрешён только в
 * местах из списка ниже.
 *
 * Список — долг, а не разрешение. Место из списка починили — уберите строку,
 * тест это потребует. Нужно прибавить месяцы — берите `addMonthsClamped`.
 */
const ALLOWED = new Set([
  // Окна «за последние N месяцев» для выборок, не сроки: сдвиг начала окна на
  // день-два ничего не решает. Долг.
  "src/lib/assistant/execute.ts",
  "src/lib/platform/weekly-report.ts",
]);

const RAW = /\.set(?:UTC)?Month\(/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe("прибавление месяцев — только с зажимом конца месяца", () => {
  it("сырой setUTCMonth/setMonth есть только в известных местах", () => {
    const offenders = walk("src").filter((f) => !ALLOWED.has(f) && RAW.test(readFileSync(f, "utf8")));
    expect(
      offenders,
      `прибавление месяцев без зажима (возьми addMonthsClamped из src/lib/marktzugang/nachweise.ts):\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("список долга не устарел", () => {
    const stale = [...ALLOWED].filter((f) => !RAW.test(readFileSync(f, "utf8")));
    expect(stale, `в этих файлах сырого прибавления месяцев больше нет — убери их из списка:\n${stale.join("\n")}`).toEqual([]);
  });
});
