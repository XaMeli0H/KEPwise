// Сторож: кто читает цену запчасти ремонта, читает и её сумму `line_total` (279).
//
// Сумма строки со склада — точная по партиям (1 × 2,50 + 2 × 3,00 = 8,50), а `unit_price`
// округлена для показа (2,83). Код, который возьмёт `unit_price` без `line_total` и умножит
// на количество, напечатает 8,49 — на экране, в досье, в выгрузке или у ассистента. Поэтому
// каждый `select` из `repair_parts`, где есть `unit_price`, обязан брать и `line_total`
// (или `*`), а `partLineCost` предпочитает `line_total`.

import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

describe("repair_parts: unit_price читается вместе с line_total", () => {
  it("ни одной выборки с unit_price без line_total", () => {
    const files = execSync('grep -rl --include=*.ts --include=*.tsx \'from("repair_parts")\' src', { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .filter((f) => !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));
    const bad: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const re = /from\("repair_parts"\)\s*\.select\(\s*(["'`])([^"'`]*)\1/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const cols = m[2];
        if (cols.includes("unit_price") && !cols.includes("line_total")) bad.push(`${file}: select("${cols}")`);
      }
      // Колонки, собранные в константу (PART_COST_COLUMNS и подобные).
      const constRe = /const\s+\w*COLUMNS\w*\s*=\s*"([^"]*)"/g;
      while ((m = constRe.exec(src))) {
        if (m[1].includes("unit_price") && !m[1].includes("line_total")) bad.push(`${file}: "${m[1]}"`);
      }
    }
    expect(bad, "select из repair_parts с unit_price обязан брать и line_total (279): сумма строки точная по партиям, unit_price округлена").toEqual([]);
  });
});
