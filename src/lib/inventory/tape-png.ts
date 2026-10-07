// PNG одной наклейки на ленту Brother P-touch — для печати с телефона через приложение
// Brother (спек 2026-10-07-ptouch-labels § 7; живая проверка 07.10 на P750W, 12 мм).
//
// AirPrint с iPhone пересчитывает PDF под своё разрешение, модули QR съезжают с точек
// принтера, и код не читается. Картинка, напечатанная из iPrint&Label, сканируется — если
// каждый модуль лежит ровно в точках принтера. Поэтому:
// - картинка рисуется в точках принтера, 8 пикселей на точку (`PX_PER_DOT`);
// - высота картинки — печатная полоса (`printDots`), а не вся ширина ленты: приложение
//   подгоняет картинку под печатную высоту, и масштаб выходит ровно 1 : 8;
// - QR — прямо из матрицы `uqr` (те же параметры, что у `qrPath(…, { version })`, PDF и
//   превью), прямоугольниками в целых точках, `crispEdges`. Растеризовать PDF нельзя:
//   `pdftoppm` сдвигает модули с сетки, это проверено;
// - текст — контурами глифов Noto Sans из того же TTF, что у PDF: системных шрифтов в
//   функции Vercel нет, а librsvg без них текст не нарисует.
// Геометрия — `tapeLayout` (та же, что у PDF), только длина у каждой картинки своя:
// приложение печатает картинку отдельной наклейкой.
import { encode } from "uqr";
import sharp from "sharp";
import { ActionError } from "@/lib/actions/action-error";
import { capHeightEm, outlinePaths } from "@/lib/reports/render/text-paths";
import { PTOUCH_MODELS, qrModuleDots, type PtouchModelKey, type TapeMm } from "./ptouch-models";
import { itemShortUrl } from "./qr";
import { tapeLayout, tapeNameText, type TapeGeometry } from "./tape-layout";

/** Пикселей на точку принтера: модуль 2 точки — квадрат 16 × 16, без полутонов на краях. */
export const PX_PER_DOT = 8;
/** Межстрочный интервал — как в PDF (tape-pdf.tsx) и превью (tape-preview.tsx). */
const NUMBER_LH = 1.1;
const NAME_LH = 1.2;

export interface TapePngItem {
  inventory_number: string;
  name: string;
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

/** Та же проверка, что у `renderTapeLabels`: виноват адрес сайта или лента — разные ответы. */
function geometry(model: PtouchModelKey, tape: TapeMm, item: TapePngItem, showName: boolean): TapeGeometry {
  const g = tapeLayout(model, tape, [{ number: item.inventory_number, name: item.name }], showName);
  if (g) return g;
  if (qrModuleDots(model, tape) !== null) {
    throw new Error(
      `Короткая ссылка вещи (${itemShortUrl("2".repeat(8))}) не помещается в QR ленты ${model} ${tape} mm: слишком длинный NEXT_PUBLIC_SITE_URL`,
    );
  }
  throw new ActionError("invLblErrTapeNoQr");
}

/** SVG наклейки в точках принтера (viewBox) и `PX_PER_DOT` пикселей на точку (размер). */
export function tapePngLayout(opts: { item: TapePngItem; model: PtouchModelKey; tape: TapeMm; showName: boolean }): TapePngLayout {
  const { item, model, tape, showName } = opts;
  const m = PTOUCH_MODELS[model];
  const t = m.tapes[tape]!;
  const g = geometry(model, tape, item, showName);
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

  // Текст — как в PDF: блок по центру полосы, строки номера, под ними название.
  const lines = g.text.numberLines[0];
  const numberFont = g.text.numberFontPt[0] / ptPerDot;
  const nameFont = g.text.nameFontPt === null ? null : g.text.nameFontPt / ptPerDot;
  const name = g.text.nameFontPt === null ? "" : tapeNameText(item.name, g);
  const textX = g.text.xPt / ptPerDot;
  const textHeight = lines.length * numberFont * NUMBER_LH + (name && nameFont ? nameFont * NAME_LH : 0);
  const textTop = (height - textHeight) / 2;
  // Базовая линия: прописные по центру своей строки.
  const baseline = (lineTop: number, font: number, lh: number, cap: number) => lineTop + (font * lh) / 2 + (font * cap) / 2;
  const boldCap = capHeightEm("bold");
  let text = lines
    .map((line, i) =>
      outlinePaths(line, textX, baseline(textTop + i * numberFont * NUMBER_LH, numberFont, NUMBER_LH, boldCap), numberFont, "bold"),
    )
    .join("");
  if (name && nameFont) {
    const top = textTop + lines.length * numberFont * NUMBER_LH;
    text += outlinePaths(name, textX, baseline(top, nameFont, NAME_LH, capHeightEm("regular")), nameFont, "regular");
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * PX_PER_DOT}" height="${height * PX_PER_DOT}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>` +
    `<path d="${qrD}" fill="#000" shape-rendering="crispEdges"/>` +
    `<g fill="#000">${text}</g>` +
    `</svg>`;
  return { widthDots: width, heightDots: height, qr: { x: qrX, y: qrY, moduleDots: mod, modules: size }, svg };
}

/**
 * PNG одной наклейки: чёрно-белый, без полутонов (принтер печатает точку или нет), с
 * плотностью «точки × 8» — у картинки реальный размер наклейки для приложений, которые
 * его читают.
 */
export async function renderTapePng(opts: { item: TapePngItem; model: PtouchModelKey; tape: TapeMm; showName: boolean }): Promise<Buffer> {
  const layout = tapePngLayout(opts);
  const dpi = PTOUCH_MODELS[opts.model].dpi * PX_PER_DOT;
  return sharp(Buffer.from(layout.svg), { density: 72 })
    .flatten({ background: "#ffffff" })
    .threshold(128)
    .withMetadata({ density: dpi })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** Имя картинки: номер и ширина ленты — кассету видно ещё до печати («INV-00001 · 12 mm.png»). */
export function tapePngFileName(number: string, tape: TapeMm): string {
  const clean = number
    .replace(/[/\\]/g, "-")
    .replace(/[:*?"<>|\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${clean || "KEPwise"} · ${String(tape).replace(".", ",")} mm.png`;
}
