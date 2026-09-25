// Сторож веса логотипов марок (public/brand).
//
// Логотип рисуется высотой 40 CSS-пикселей (make-logo.tsx, h-10) — простым
// <img>, мимо оптимизатора картинок. До 25.09 в папке лежали исходники из
// открытого набора как есть: Fiat 1013×992 и 426 КБ, Iveco 3404×647 и 348 КБ,
// всего 1,4 МБ. На автопарке с тремя марками это 640 КБ картинок — замер при
// медленном 4G: страница догружалась 7 секунд, из них четыре — логотипы.
//
// Правило: PNG не выше 120 px (40 px × плотность 3) и не шире 336 px
// (max-w-28 × 3); вес при этом выходит 4–11 КБ. Новую марку ужимать тем же
// способом: sharp → resize({ height: 120, width: 336, fit: "inside" }) →
// png({ palette: true, compressionLevel: 9 }).

import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const DIR = "public/brand";
const MAX_BYTES = 24 * 1024;

describe("логотипы марок лёгкие", () => {
  it(`каждый файл в ${DIR} не тяжелее ${MAX_BYTES / 1024} КБ`, () => {
    const heavy = readdirSync(DIR)
      .filter((f) => /\.(png|jpe?g|webp|svg)$/.test(f))
      .map((f) => ({ f, kb: Math.round(statSync(join(DIR, f)).size / 1024) }))
      .filter((x) => x.kb * 1024 > MAX_BYTES);
    expect(
      heavy,
      `Логотип рисуется высотой 40 px, а файл тяжёлый — на медленном интернете это секунды загрузки ` +
        `автопарка. Ужми до 120 px в высоту (см. шапку теста):\n` +
        heavy.map((x) => `${x.f}: ${x.kb} КБ`).join("\n"),
    ).toEqual([]);
  });
});
