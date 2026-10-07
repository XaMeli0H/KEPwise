// Раскладка QR-наклейки на ленте Brother P-touch (спек 2026-10-07-ptouch-labels, § 6).
//
// Чистая геометрия: всё считается в точках принтера (целые там, где это важно для QR)
// и только в конце переводится в пункты PDF. Страница = длина наклейки × полная ширина
// ленты (альбомная); содержимое стоит в печатной полосе со смещением `offsetDots` от
// верхнего края — так драйвер кладёт страницу на ленту 1:1, и модуль QR остаётся целым
// числом точек.
//
// Вдоль ленты: 4 модуля тихой зоны → QR (25 модулей) → 2 модуля промежутка → текст → 2 мм поля.
// В одной пачке одна длина — по самой длинной наклейке: AirPrint и драйверы держат один
// размер носителя на задание.
import { NUMBER_CHAR_EM, numberFontSize, shortName, splitNumber } from "./label-text";
import { PTOUCH_MODELS, qrModuleDots, type PtouchModelKey, type TapeMm } from "./ptouch-models";

export interface TapeLabelText {
  number: string;
  name: string | null;
}

export interface TapeGeometry {
  lengthMm: number;
  tapeMm: TapeMm;
  /** Страница: длина наклейки × ширина ленты (альбомная). */
  pageWidthPt: number;
  pageHeightPt: number;
  qr: { xPt: number; yPt: number; sizePt: number; moduleDots: number };
  text: {
    xPt: number;
    widthPt: number;
    bandTopPt: number;
    bandHeightPt: number;
    /** По наклейке: одна или две строки номера (склейка = номер целиком). */
    numberLines: string[][];
    /** По наклейке: кегль номера. */
    numberFontPt: number[];
    /** Кегль названия; null — название не печатается (выключено или лента уже 18 мм). */
    nameFontPt: number | null;
  };
}

const MM = 72 / 25.4;
/** Модулей в QR короткой ссылки (версия 2, спек § 4). */
const QR_MODULES = 25;
const QUIET_MODULES = 4;
const GAP_MODULES = 2;
const END_MARGIN_MM = 2;
/** Сколько места вдоль ленты отдаём тексту, прежде чем уменьшать номер или переносить его. */
const MAX_TEXT_MM = 60;
/** Название и перенос номера в две строки — только на ленте от 18 мм. */
const WIDE_TAPE_MM = 18;
/** Высота шрифта номера — 55 % печатной полосы, названия — 25 %. */
const NUMBER_SHARE = 0.55;
const NAME_SHARE = 0.25;
/** Две строки номера без названия занимают до 80 % полосы. */
const TWO_LINES_NO_NAME_SHARE = 0.8;
/** Средняя ширина знака обычного Noto Sans с запасом, в долях кегля. */
const NAME_CHAR_EM = 0.6;
const NAME_MAX_CHARS = 40;

function lineWidth(line: string, fontPt: number): number {
  return Array.from(line).length * NUMBER_CHAR_EM * fontPt;
}

/** Одна геометрия на всю пачку: длина — по самой длинной наклейке. null — лента не годится под QR. */
export function tapeLayout(
  model: PtouchModelKey,
  tape: TapeMm,
  labels: TapeLabelText[],
  showName: boolean,
): TapeGeometry | null {
  const m = PTOUCH_MODELS[model];
  const t = m?.tapes[tape];
  const mod = qrModuleDots(model, tape);
  if (!m || !t || mod === null) return null;

  const ptPerDot = 72 / m.dpi;
  const mmPerDot = 25.4 / m.dpi;
  const bandPt = t.printDots * ptPerDot;
  const capPt = MAX_TEXT_MM * MM;
  const wide = tape >= WIDE_TAPE_MM;
  const nameFontPt = showName && wide ? bandPt * NAME_SHARE : null;
  const oneLineBase = bandPt * NUMBER_SHARE;
  const twoLineBase = (bandPt * (nameFontPt === null ? TWO_LINES_NO_NAME_SHARE : NUMBER_SHARE)) / 2;

  const numberLinesOut: string[][] = [];
  const numberFontOut: number[] = [];
  let textPt = 0;
  for (const label of labels) {
    let lines = [label.number];
    let font = numberFontSize(label.number, capPt, oneLineBase);
    if (wide && Array.from(label.number).length >= 4) {
      const split = splitNumber(label.number);
      const longest = split.reduce((a, b) => (Array.from(b).length > Array.from(a).length ? b : a));
      const splitFont = numberFontSize(longest, capPt, twoLineBase);
      if (splitFont > font) {
        lines = split;
        font = splitFont;
      }
    }
    numberLinesOut.push(lines);
    numberFontOut.push(font);
    textPt = Math.max(textPt, ...lines.map((l) => lineWidth(l, font)));
    if (nameFontPt !== null && label.name) {
      const name = shortName(label.name, NAME_MAX_CHARS);
      textPt = Math.max(textPt, Math.min(capPt, Array.from(name).length * NAME_CHAR_EM * nameFontPt));
    }
  }

  // Вдоль ленты — целые точки принтера.
  const qrDots = QR_MODULES * mod;
  const quiet = QUIET_MODULES * mod;
  const gap = GAP_MODULES * mod;
  const textDots = Math.ceil(textPt / ptPerDot - 1e-9);
  const marginDots = Math.ceil(END_MARGIN_MM / mmPerDot);
  const contentDots = quiet + qrDots + gap + textDots + marginDots;
  const minDots = Math.ceil(m.minFeedMm / mmPerDot - 1e-9);
  const lengthDots = Math.max(contentDots, minDots);
  const shift = Math.floor((lengthDots - contentDots) / 2);
  const qrX = shift + quiet;
  const textX = qrX + qrDots + gap;

  // Поперёк ленты: QR по центру печатной полосы, сдвиг — целыми точками.
  const qrY = t.offsetDots + Math.floor((t.printDots - qrDots) / 2);

  return {
    lengthMm: lengthDots * mmPerDot,
    tapeMm: tape,
    pageWidthPt: lengthDots * ptPerDot,
    pageHeightPt: tape * MM,
    qr: { xPt: qrX * ptPerDot, yPt: qrY * ptPerDot, sizePt: qrDots * ptPerDot, moduleDots: mod },
    text: {
      xPt: textX * ptPerDot,
      widthPt: textDots * ptPerDot,
      bandTopPt: t.offsetDots * ptPerDot,
      bandHeightPt: bandPt,
      numberLines: numberLinesOut,
      numberFontPt: numberFontOut,
      nameFontPt,
    },
  };
}

/** Название под ширину текста наклейки, по слову; пусто, если название не печатается. */
export function tapeNameText(name: string, g: TapeGeometry): string {
  const font = g.text.nameFontPt;
  if (font === null) return "";
  const fit = Math.min(NAME_MAX_CHARS, Math.floor(g.text.widthPt / (NAME_CHAR_EM * font) + 1e-9));
  return fit >= 2 ? shortName(name, fit) : "";
}
