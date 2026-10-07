// PNG наклеек на ленту Brother P-touch — для печати с телефона через приложение Brother
// (спек 2026-10-07-ptouch-labels § 7; живые проверки 07.10 на P750W, 12 мм): одна наклейка
// или лента до `TAPE_STRIP_MAX` наклеек одной картинкой.
//
// Это ЕДИНСТВЕННЫЙ путь печати ленты (решение владельца 07.10). AirPrint (iPhone и Mac)
// пересчитывает PDF под своё разрешение, модули QR съезжают с точек
// принтера, и код не читается. Картинка, напечатанная из iPrint&Label, сканируется — если
// каждый модуль лежит ровно в точках принтера. Поэтому:
// - картинка рисуется в точках принтера, 2 пикселя на точку (`PX_PER_DOT`). Проверено
//   владельцем 07.10: при 8 пикселях на точку (лента из 5 наклеек — 12088 px) приложение
//   пересчитывало картинку, и QR расплывался; при 2 (3022 × 140) — чётко; при 1 — хуже;
// - высота картинки — печатная полоса (`printDots`), а не вся ширина ленты: приложение
//   подгоняет картинку под печатную высоту, и масштаб выходит ровно 1 : 2;
// - QR — прямо из матрицы `uqr` (те же параметры, что у `qrPath(…, { version })` и
//   превью), прямоугольниками в целых точках, `crispEdges`. Растеризовать PDF нельзя:
//   `pdftoppm` сдвигает модули с сетки, это проверено;
// - текст — контурами глифов Noto Sans из того же TTF, что у PDF досье: системных шрифтов в
//   функции Vercel нет, а librsvg без них текст не нарисует.
// Геометрия — `tapeLayout` (та же, что у превью), длина у каждой наклейки своя.
//
// Лента (`renderTapeStripPng`): приложение вставляет только ОДНУ картинку за раз («Вставить
// объект» → «Изображение», без множественного выбора), поэтому пачку отдаём лентами —
// наклейки подряд, каждая своей длины, между ними 2 мм белого с пунктиром посередине:
// по нему режут ножницами. Владелец напечатал так 5 наклеек, все QR сканируются.
import { encode } from "uqr";
import sharp from "sharp";
import { ActionError } from "@/lib/actions/action-error";
import { capHeightEm, outlinePaths } from "@/lib/reports/render/text-paths";
import { PTOUCH_MODELS, TAPE_STRIP_MAX, qrModuleDots, type PtouchModelKey, type TapeMm } from "./ptouch-models";
import { itemShortUrl } from "./qr";
import { tapeLayout, type TapeGeometry } from "./tape-layout";

export { TAPE_STRIP_MAX };

/** Пикселей на точку принтера: модуль 2 точки — квадрат 4 × 4, без полутонов на краях. */
export const PX_PER_DOT = 2;
/** Промежуток между наклейками на ленте, мм; пунктир разреза — посередине. */
const STRIP_GAP_MM = 2;
/** Штрих и пропуск пунктира, мм. */
const DASH_MM = 0.5;
/** Межстрочный интервал — как в превью (tape-preview.tsx). */
const NUMBER_LH = 1.1;

export interface TapePngItem {
  inventory_number: string;
  qr_code: string;
}

export interface TapePngLayout {
  /** Размер картинки в точках принтера: длина наклейки × печатная полоса. */
  widthDots: number;
  heightDots: number;
  /** QR в точках относительно печатной полосы. */
  qr: { x: number; y: number; moduleDots: number; modules: number };
  svg: string;
}

/** Содержимое наклейки (QR и номер) в точках, без обёртки `<svg>` и фона. */
interface TapeLabelBody extends Omit<TapePngLayout, "svg"> {
  body: string;
}

/** Не легла раскладка: виноват адрес сайта (сбой сборки) или лента (код для человека) — разные ответы. */
function geometry(model: PtouchModelKey, tape: TapeMm, item: TapePngItem): TapeGeometry {
  const g = tapeLayout(model, tape, [{ number: item.inventory_number }]);
  if (g) return g;
  if (qrModuleDots(model, tape) !== null) {
    throw new Error(
      `Короткая ссылка вещи (${itemShortUrl("2".repeat(8))}) не помещается в QR ленты ${model} ${tape} mm: слишком длинный NEXT_PUBLIC_SITE_URL`,
    );
  }
  throw new ActionError("invLblErrTapeNoQr");
}

function labelBody(opts: { item: TapePngItem; model: PtouchModelKey; tape: TapeMm }): TapeLabelBody {
  const { item, model, tape } = opts;
  const m = PTOUCH_MODELS[model];
  const t = m.tapes[tape]!;
  const g = geometry(model, tape, item);
  const ptPerDot = 72 / m.dpi;
  const dots = (pt: number) => Math.round(pt / ptPerDot);

  const width = dots(g.pageWidthPt);
  const height = t.printDots;
  const mod = g.qr.moduleDots;
  // Раскладка считает от края ленты; картинка — только печатная полоса.
  const qrX = dots(g.qr.xPt);
  const qrY = dots(g.qr.yPt) - t.offsetDots;

  const { data, size } = encode(itemShortUrl(item.qr_code), {
    ecc: "M",
    boostEcc: true,
    minVersion: g.qr.version,
    maxVersion: g.qr.version,
    border: 0,
  });
  if (size !== g.qr.modules) {
    throw new Error(`QR короткой ссылки — ${size} модулей вместо ${g.qr.modules}: модуль не ляжет в целые точки принтера`);
  }
  let qrD = "";
  for (let y = 0; y < size; y++) {
    const row = data[y];
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < size && row[end]) end++;
      const w = (end - x) * mod;
      qrD += `M${qrX + x * mod} ${qrY + y * mod}h${w}v${mod}h-${w}z`;
      x = end;
    }
  }

  // Текст — как в превью: строки номера блоком по центру полосы (название вещи на ленту не печатаем).
  const lines = g.text.numberLines[0];
  const numberFont = g.text.numberFontPt[0] / ptPerDot;
  const textX = g.text.xPt / ptPerDot;
  const textHeight = lines.length * numberFont * NUMBER_LH;
  const textTop = (height - textHeight) / 2;
  // Базовая линия: прописные по центру своей строки.
  const baseline = (lineTop: number, font: number, lh: number, cap: number) => lineTop + (font * lh) / 2 + (font * cap) / 2;
  const boldCap = capHeightEm();
  const text = lines
    .map((line, i) =>
      outlinePaths(line, textX, baseline(textTop + i * numberFont * NUMBER_LH, numberFont, NUMBER_LH, boldCap), numberFont),
    )
    .join("");

  const body = `<path d="${qrD}" fill="#000" shape-rendering="crispEdges"/>` + `<g fill="#000">${text}</g>`;
  return { widthDots: width, heightDots: height, qr: { x: qrX, y: qrY, moduleDots: mod, modules: size }, body };
}

function svgDoc(width: number, height: number, content: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * PX_PER_DOT}" height="${height * PX_PER_DOT}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>` +
    content +
    `</svg>`
  );
}

/** SVG наклейки в точках принтера (viewBox) и `PX_PER_DOT` пикселей на точку (размер). */
export function tapePngLayout(opts: { item: TapePngItem; model: PtouchModelKey; tape: TapeMm }): TapePngLayout {
  const { body, ...rest } = labelBody(opts);
  return { ...rest, svg: svgDoc(rest.widthDots, rest.heightDots, body) };
}

export interface TapeStripLayout {
  /** Размер всей ленты в точках принтера. */
  widthDots: number;
  heightDots: number;
  /** Наклейки по порядку: левый край в точках и раскладка самой наклейки (QR — от её края). */
  labels: Array<{ x: number; layout: Omit<TapePngLayout, "svg"> }>;
  /** Промежутки между наклейками: левый край, ширина и столбец пунктира, в точках. */
  gaps: Array<{ x: number; width: number; cutX: number }>;
  /** Пунктир: штрих и пропуск в точках. */
  dash: { on: number; off: number };
  svg: string;
}

/**
 * Лента из нескольких наклеек одной картинкой: подряд в заданном порядке, каждая своей
 * длины; между соседними — `STRIP_GAP_MM` белого с вертикальным пунктиром в 1 точку
 * посередине. Одна вещь — ровно та же картинка, что `tapePngLayout`.
 */
export function tapeStripLayout(opts: { items: TapePngItem[]; model: PtouchModelKey; tape: TapeMm }): TapeStripLayout {
  const { items, model, tape } = opts;
  if (items.length < 1 || items.length > TAPE_STRIP_MAX) {
    throw new Error(`Лента — от 1 до ${TAPE_STRIP_MAX} наклеек, передано ${items.length}`);
  }
  const dpi = PTOUCH_MODELS[model].dpi;
  const mmDots = (mm: number) => Math.max(1, Math.round((mm / 25.4) * dpi));
  const gapDots = mmDots(STRIP_GAP_MM);
  const dash = { on: mmDots(DASH_MM), off: mmDots(DASH_MM) };
  const bodies = items.map((item) => labelBody({ item, model, tape }));
  const height = bodies[0].heightDots;

  // Пунктир от верхнего края полосы: штрих, пропуск, штрих… последний штрих обрезан полосой.
  let dashD = "";
  for (let y = 0; y < height; y += dash.on + dash.off) dashD += `M0 ${y}h1v${Math.min(dash.on, height - y)}h-1z`;

  const labels: TapeStripLayout["labels"] = [];
  const gaps: TapeStripLayout["gaps"] = [];
  let x = 0;
  let content = "";
  bodies.forEach(({ body, ...layout }, i) => {
    if (i > 0) {
      const cutX = x + Math.floor(gapDots / 2);
      gaps.push({ x, width: gapDots, cutX });
      content += `<path transform="translate(${cutX} 0)" d="${dashD}" fill="#000" shape-rendering="crispEdges"/>`;
      x += gapDots;
    }
    labels.push({ x, layout });
    content += `<g transform="translate(${x} 0)">${body}</g>`;
    x += layout.widthDots;
  });
  return { widthDots: x, heightDots: height, labels, gaps, dash, svg: svgDoc(x, height, content) };
}

/**
 * PNG: чёрно-белый, без полутонов (принтер печатает точку или нет), с плотностью
 * «dpi принтера × PX_PER_DOT» — у картинки реальный размер наклейки для приложений,
 * которые его читают.
 */
async function rasterize(svg: string, model: PtouchModelKey): Promise<Buffer> {
  const dpi = PTOUCH_MODELS[model].dpi * PX_PER_DOT;
  return sharp(Buffer.from(svg), { density: 72 })
    .flatten({ background: "#ffffff" })
    .threshold(128)
    .withMetadata({ density: dpi })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** PNG одной наклейки. */
export async function renderTapePng(opts: { item: TapePngItem; model: PtouchModelKey; tape: TapeMm }): Promise<Buffer> {
  return rasterize(tapePngLayout(opts).svg, opts.model);
}

/** PNG ленты из 1…`TAPE_STRIP_MAX` наклеек (см. `tapeStripLayout`). */
export async function renderTapeStripPng(opts: { items: TapePngItem[]; model: PtouchModelKey; tape: TapeMm }): Promise<Buffer> {
  return rasterize(tapeStripLayout(opts).svg, opts.model);
}

function cleanNumber(number: string): string {
  return number
    .replace(/[/\\]/g, "-")
    .replace(/[:*?"<>|\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const tapeSuffix = (tape: TapeMm) => `${String(tape).replace(".", ",")} mm.png`;

/** Имя картинки: номер и ширина ленты — кассету видно ещё до печати («INV-00001 · 12 mm.png»). */
export function tapePngFileName(number: string, tape: TapeMm): string {
  return `${cleanNumber(number) || "KEPwise"} · ${tapeSuffix(tape)}`;
}

/**
 * Имя картинки-ленты: первый и последний номер и ширина ленты
 * («INV-00001 … INV-00010 · 12 mm.png»). Одна наклейка — как `tapePngFileName`.
 */
export function tapeStripFileName(numbers: string[], tape: TapeMm): string {
  if (numbers.length <= 1) return tapePngFileName(numbers[0] ?? "", tape);
  const first = cleanNumber(numbers[0]) || "KEPwise";
  const last = cleanNumber(numbers[numbers.length - 1]) || "KEPwise";
  return `${first} … ${last} · ${tapeSuffix(tape)}`;
}
