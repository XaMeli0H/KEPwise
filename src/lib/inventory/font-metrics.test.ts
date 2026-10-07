// @vitest-environment node
// Таблица ширин сверяется с самими TTF: сменили шрифт — перегенерировать
// (node scripts/gen-font-metrics.mjs > src/lib/inventory/font-metrics.ts).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { create } from "fontkit";
import { NOTO_SANS_BOLD_EM, NOTO_SANS_REGULAR_EM } from "./font-metrics";

const DIR = "src/lib/reports/render/fonts";

describe("font-metrics", () => {
  for (const [file, table] of [["NotoSans-Bold.ttf", NOTO_SANS_BOLD_EM], ["NotoSans-Regular.ttf", NOTO_SANS_REGULAR_EM]] as const) {
    it(`${file}: ширины совпадают со шрифтом и покрывают номер`, () => {
      const font = create(readFileSync(`${DIR}/${file}`)) as unknown as {
        unitsPerEm: number;
        glyphForCodePoint(cp: number): { advanceWidth: number };
      };
      for (const ch of Array.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß -/._")) {
        expect(table[ch], ch).toBeDefined();
        const real = font.glyphForCodePoint(ch.codePointAt(0)!).advanceWidth / font.unitsPerEm;
        expect(table[ch]).toBeGreaterThanOrEqual(real);
        expect(table[ch] - real).toBeLessThan(0.0002);
      }
    });
  }
});
