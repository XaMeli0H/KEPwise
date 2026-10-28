// Сторож: стоимость склада считается по партиям (279), а не «остаток × последняя цена».
//
// До 279 плитка «Стоимость склада» умножала остаток на цену последней закупки: купили 10 л
// по 2,50 и 6 л по 3,00 — склад «стоил» 48 €, хотя заплатили 43. Владелец увидел склад
// дороже всех закупок за год (28.10). Правило теперь одно — `stockValueFromLots` из
// `src/lib/workshop/lots.ts`: Σ остаток партии × её цена. Этот тест не даёт вернуть старую
// формулу ни на экран склада, ни в чтение, ни в обзор мастерской.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const FILES = [
  "src/app/(app)/workshop/stock/page.tsx",
  "src/lib/workshop/query.ts",
  "src/lib/workshop/overview.ts",
  "src/components/workshop/workshop-overview.tsx",
  "src/lib/workshop/logic.ts",
];

describe("стоимость склада — только по партиям", () => {
  for (const file of FILES) {
    it(`${file}: нет «остаток × последняя цена» и нет stockValue(`, () => {
      const src = readFileSync(file, "utf8").replace(/\/\/[^\n]*/g, "");
      expect(src, `${file}: стоимость склада считается по партиям (stockValueFromLots), а не по последней цене — 279`).not.toMatch(
        /balance\s*\*\s*[\w.]*lastUnitPrice|lastUnitPrice\s*\*\s*[\w.]*balance|\bstockValue\(/,
      );
    });
  }

  it("экран склада берёт сумму из lots.ts", () => {
    const src = readFileSync("src/app/(app)/workshop/stock/page.tsx", "utf8");
    expect(src).toMatch(/from "@\/lib\/workshop\/lots"/);
  });
});
