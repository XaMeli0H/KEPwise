// Сторож контраста токенов (спек Liquid Glass, Р9): текст цветом статуса и
// приглушённый текст читаются на карточке в обеих палитрах — WCAG AA 4,5:1.
// Карточка в стекле полупрозрачна (58 % над фоном), поэтому меряем на смеси
// карточки с фоном — так, как видит глаз (без свечения акцента: оно светлее у
// светлой и темнее у тёмной палитры только по краю экрана).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v * t + b[i] * (1 - t));
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("контраст текста на стеклянной карточке ≥ 4,5", () => {
  for (const [name, sel] of [["светлая", ":root"], ["тёмно-синяя", ".dark"]] as const) {
    it(name, () => {
      const t = block(sel);
      const card = mix(hex(t.card), hex(t.background), 0.58);
      const low: string[] = [];
      for (const k of ["foreground", "muted-foreground", "warning", "danger", "success"]) {
        const r = ratio(hex(t[k]), card);
        if (r < 4.5) low.push(`${k} ${t[k]}: ${r.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }
});
