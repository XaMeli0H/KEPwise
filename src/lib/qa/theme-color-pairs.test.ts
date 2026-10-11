// Сторож пар цветов (спек Liquid Glass, светлое оформление 11.10).
//
// До 10.10 почти все сидели в тёмной теме, и цвета подбирали под неё: подпись
// «День рождения» была text-amber-300 — на белом её не видно. С «Авто» светлое
// стало обычным. Правило: цвет, который читается только на одном фоне, ставится
// парой — для светлого и для тёмного (`dark:`):
// • текст светлого оттенка (-200/-300/-400) — только в паре со светлой темой
//   (рядом с ним на той же строке должен быть dark:, т.е. сам он — для тёмной);
// • светлая заливка (-50/-100) — только в паре с dark:bg-…, иначе в тёмной теме
//   горит белым пятном.
// Лендинг, PDF и печатные листы — своя палитра, их не проверяем.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const HUES = "red|amber|emerald|green|sky|blue|yellow|orange|rose|fuchsia|violet|teal|cyan|lime|indigo|purple|pink";
const SKIP = /src\/app\/page\.tsx|components\/landing|opengraph|wall-sheet|\/reports\/render\//;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

const files = ["src/app", "src/components", "src/lib"].flatMap((d) => walk(join(process.cwd(), d)));

describe("цвета статусов — парой для светлой и тёмной темы", () => {
  it("светлый текст (-200…-400) и светлая заливка (-50/-100) — только с dark:-парой", () => {
    const textLight = new RegExp(`(?<![:\\w-])text-(${HUES})-(200|300|400)\\b`);
    const bgLight = new RegExp(`(?<![:\\w-])bg-(${HUES})-(50|100)\\b`);
    const bad: string[] = [];
    for (const f of files) {
      const rel = relative(process.cwd(), f);
      if (SKIP.test(rel)) continue;
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (textLight.test(line) && !/\bdark:/.test(line)) bad.push(`${rel}:${i + 1} текст ${line.match(textLight)![0]}`);
        if (bgLight.test(line) && !/\bdark:bg-/.test(line)) bad.push(`${rel}:${i + 1} заливка ${line.match(bgLight)![0]}`);
      });
    }
    expect(bad, "Поставь пару: text-amber-700 dark:text-amber-300 / bg-amber-100 dark:bg-amber-500/20").toEqual([]);
  });
});
