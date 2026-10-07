// Надписи SVG → контуры глифов (находка IS1). sharp растеризует SVG через librsvg, а
// тому нужны системные шрифты; в серверной функции Vercel их нет, и номера меток на
// эскизах досье пропали бы — белый кружок без цифры. Поэтому перед растеризацией каждая
// <text> заменяется контурами из того же NotoSans-Bold.ttf, что и в PDF (шрифт уже
// попадает в функцию маршрута через outputFileTracingIncludes, next.config.ts).
//
// Растровый путь досье (image-prep svgToPng): HTML-акт осмотра (damage-report-html.ts)
// рисует тот же renderSketchSvg в браузере, и там <text> остаётся. `outlinePaths` берёт и
// PNG наклейки на ленту (inventory/tape-png.ts): номер там тем же жирным начертанием.
import fs from "node:fs";
import path from "node:path";
import { create, type FontkitFont } from "fontkit";

let bold: FontkitFont | null = null;

/** Шрифт — один раз на процесс: тёплый инстанс функции собирает много досье и наклеек. */
function outlineFont(): FontkitFont {
  if (!bold) {
    const file = path.join(process.cwd(), "src/lib/reports/render/fonts/NotoSans-Bold.ttf");
    bold = create(fs.readFileSync(file));
  }
  return bold;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Высота прописных в долях кегля (Noto Sans — 0,714). */
export function capHeightEm(): number {
  const font = outlineFont();
  return font.capHeight / font.unitsPerEm;
}

/** Ширина строки кеглем `size` — по advance глифов после раскладки fontkit. */
export function outlineWidth(text: string, size: number): number {
  const font = outlineFont();
  const run = font.layout(text);
  return (run.positions.reduce((sum, p) => sum + p.xAdvance, 0) * size) / font.unitsPerEm;
}

/**
 * Строка → контуры глифов (`<path>` без заливки — её задаёт родитель). `x` — начало строки,
 * `baseline` — базовая линия. Контуры в единицах шрифта с осью y вверх — отсюда scale(s, -s).
 */
export function outlinePaths(text: string, x: number, baseline: number, size: number): string {
  const font = outlineFont();
  const s = size / font.unitsPerEm;
  const run = font.layout(text);
  let pen = 0;
  const parts: string[] = [];
  run.glyphs.forEach((glyph, i) => {
    const pos = run.positions[i];
    const d = glyph.path.toSVG();
    if (d) {
      const gx = round(x + (pen + pos.xOffset) * s);
      const gy = round(baseline - pos.yOffset * s);
      parts.push(`<path d="${d}" transform="translate(${gx} ${gy}) scale(${round(s)} ${round(-s)})"/>`);
    }
    pen += pos.xAdvance;
  });
  return parts.join("");
}

function attr(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? m[1] : null;
}

function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Одна надпись → группа контуров. Позиция как у исходной <text>:
 * - text-anchor middle / end / start — сдвиг на ширину строки по сумме advance глифов;
 * - dominant-baseline central — середина высоты прописных (capHeight / 2) на y, так цифра
 *   стоит по центру кружка; без него — y это базовая линия.
 * Контуры глифов в единицах шрифта с осью y вверх — отсюда scale(s, -s).
 */
function textToPaths(attrs: string, raw: string): string {
  const text = decode(raw);
  if (!text) return "";
  const x = Number(attr(attrs, "x") ?? 0);
  const y = Number(attr(attrs, "y") ?? 0);
  const size = Number(attr(attrs, "font-size") ?? 16);
  const fill = attr(attrs, "fill") ?? "#000";
  const anchor = attr(attrs, "text-anchor") ?? "start";
  const central = attr(attrs, "dominant-baseline") === "central";

  const width = outlineWidth(text, size);
  const startX = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  const baseline = central ? y + (capHeightEm() * size) / 2 : y;
  return `<g fill="${fill}">${outlinePaths(text, startX, baseline, size)}</g>`;
}

/** Все <text>…</text> в SVG — контурами. Вложенной разметки в надписях эскизов нет. */
export function svgTextToPaths(svg: string): string {
  return svg.replace(/<text\b([^>]*)>([^<]*)<\/text>/g, (_, attrs: string, content: string) => textToPaths(attrs, content));
}
