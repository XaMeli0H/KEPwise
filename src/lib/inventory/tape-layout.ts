// Раскладка QR-наклейки на ленте Brother P-touch (спек 2026-10-07-ptouch-labels, § 6).
//
// Чистая геометрия: всё считается в точках принтера (целые там, где это важно для QR)
// и только в конце переводится в пункты PDF. Страница = длина наклейки × полная ширина
// ленты (альбомная); содержимое стоит в печатной полосе со смещением `offsetDots` от
// верхнего края — так драйвер кладёт страницу на ленту 1:1, и модуль QR остаётся целым
// числом точек.
//
// Вдоль ленты: 4 модуля тихой зоны → QR → 4 модуля тихой зоны → текст → 2 мм поля.
// QR — версии из `tapeQrSpec`: модуль того же размера, что у версии 2, а версия — самая
// крупная, что помещается в полосу; лишние модули уходят в коррекцию ошибок.
// В одной пачке одна длина — по самой длинной наклейке: AirPrint и драйверы держат один
// размер носителя на задание.
import { encode } from "uqr";
import { NOTO_SANS_BOLD_EM, NOTO_SANS_REGULAR_EM } from "./font-metrics";
import { shortName, splitNumber } from "./label-text";
import {
  MAX_QR_MM,
  PTOUCH_MODELS,
  TAPE_WIDTHS,
  isPtouchModel,
  qrModuleDots,
  type PtouchModelKey,
  type TapeMm,
} from "./ptouch-models";
import { itemShortUrl } from "./qr";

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
  /** QR: версия и число модулей — из `tapeQrSpec`; PDF и превью рисуют код ровно этой версии. */
  qr: {
    xPt: number;
    yPt: number;
    sizePt: number;
    moduleDots: number;
    version: number;
    modules: number;
    ecc: QrEcc;
  };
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
/** Тихая зона QR — 4 модуля с каждой стороны вдоль ленты (спек § 6): и до края, и до текста. */
const QUIET_MODULES = 4;
const GAP_MODULES = 4;
const END_MARGIN_MM = 2;
/**
 * Место под текст вдоль ленты, прежде чем номер уменьшается или переносится. 40 мм — чтобы
 * наклейка оставалась офисного размера: QR + поля + 40 мм ≈ 65 мм на ленте 24 мм.
 */
const MAX_TEXT_MM = 40;
/** Перенос номера в две строки и название — только на ленте от 18 мм. */
const WIDE_TAPE_MM = 18;
/** Высота шрифта номера — 55 % печатной полосы, названия — 25 % (спек § 6)… */
const NUMBER_SHARE = 0.55;
const NAME_SHARE = 0.25;
/** …две строки номера без названия занимают до 80 % полосы. */
const TWO_LINES_NO_NAME_SHARE = 0.8;
/**
 * …но номер не крупнее 16 pt: прописные ≈ 4 мм читаются с вытянутой руки, а крупнее —
 * только длиннее наклейка (55 % полосы на 24 мм — это 28 pt и наклейка ≈ 85 мм).
 * С ним `INV-00001` на 24 мм — ≈ 54 мм ленты.
 */
const NUMBER_MAX_PT = 16;
/** Номер не мельче 14 pt считаем читаемым: среди таких вариантов берём более короткую наклейку. */
const LEGIBLE_PT = 14;
/** На узкой ленте (9–12 мм) номер уменьшается до 6 pt, но не урезается. */
const MIN_PT = 6;
const NAME_MAX_CHARS = 40;

/** Самая широкая буква таблицы — для незнакомых знаков: оценка остаётся с запасом. */
const BOLD_FALLBACK = Math.max(...Object.values(NOTO_SANS_BOLD_EM));
const REGULAR_FALLBACK = Math.max(...Object.values(NOTO_SANS_REGULAR_EM));

function emWidth(text: string, table: Readonly<Record<string, number>>, fallback: number): number {
  let w = 0;
  for (const ch of Array.from(text)) w += table[ch] ?? fallback;
  return w;
}

/** Ширина строки номера (Noto Sans Bold) в пунктах — по настоящим ширинам знаков шрифта. */
export function numberWidthPt(text: string, fontPt: number): number {
  return emWidth(text, NOTO_SANS_BOLD_EM, BOLD_FALLBACK) * fontPt;
}

/** Ширина строки названия (Noto Sans Regular) в пунктах. */
export function nameWidthPt(text: string, fontPt: number): number {
  return emWidth(text, NOTO_SANS_REGULAR_EM, REGULAR_FALLBACK) * fontPt;
}

interface NumberCandidate {
  lines: string[];
  font: number;
  width: number;
}

function candidate(lines: string[], base: number, capPt: number): NumberCandidate {
  const em = Math.max(...lines.map((l) => numberWidthPt(l, 1)), 1e-9);
  const font = Math.max(MIN_PT, Math.min(base, capPt / em));
  return { lines, font, width: em * font };
}

/**
 * Номер на ленте. Правило отличается от `numberLines` листа A4: там вторая строка нужна,
 * чтобы номер не стал мельче 8 pt; здесь — чтобы наклейка стала короче. На ленте от 18 мм
 * номер, не влезающий одной строкой в MAX_TEXT_MM, переносится, если две строки дают
 * наклейку короче при кегле ≥ 14 pt; если читаемо не выходит ни так, ни так — берём
 * вариант с более крупным кеглем. На 9–12 мм — всегда одна строка, до 6 pt.
 */
function layoutNumber(number: string, wide: boolean, base1: number, base2: number, capPt: number): NumberCandidate {
  const one = candidate([number], base1, capPt);
  if (!wide || Array.from(number).length < 4 || numberWidthPt(number, base1) <= capPt) return one;
  const two = candidate(splitNumber(number), base2, capPt);
  const oneOk = one.font >= LEGIBLE_PT;
  const twoOk = two.font >= LEGIBLE_PT;
  if (oneOk && twoOk) return two.width < one.width ? two : one;
  if (oneOk !== twoOk) return twoOk ? two : one;
  return two.font > one.font ? two : one;
}

export type QrEcc = "L" | "M" | "Q" | "H";

/** Какую долю кода восстанавливает уровень коррекции QR, % (ISO/IEC 18004). */
export const ECC_RECOVERY_PCT: Readonly<Record<QrEcc, number>> = { L: 7, M: 15, Q: 25, H: 30 };

export interface TapeQrSpec {
  version: number;
  /** Модулей по стороне: 17 + 4 · версия. */
  modules: number;
  /** Точек принтера на модуль — как у версии 2 (`qrModuleDots`). */
  moduleDots: number;
  /** Уровень коррекции, который `qrPath(…, { version })` выберет для короткой ссылки. */
  ecc: QrEcc;
}

let shortUrlVersion: number | undefined;
const eccByVersion = new Map<number, QrEcc>();

/**
 * Уровень коррекции короткой ссылки в этой версии — как его выбирает `boostEcc` у `qrPath`:
 * самый высокий из M, Q, H, в который ссылка ещё помещается (`uqr` сам его не сообщает).
 */
function shortUrlEcc(version: number): QrEcc {
  let ecc = eccByVersion.get(version);
  if (ecc) return ecc;
  ecc = "M";
  for (const level of ["H", "Q"] as const) {
    try {
      encode(itemShortUrl("2".repeat(8)), { ecc: level, minVersion: version, maxVersion: version, border: 0 });
      ecc = level;
      break;
    } catch {
      // Не помещается на этом уровне — пробуем уровнем ниже.
    }
  }
  eccByVersion.set(version, ecc);
  return ecc;
}

/**
 * Наименьшая версия QR, в которую влезает короткая ссылка вещи (коррекция M). Длина ссылки у
 * всех кодов одна и алфавит один, поэтому хватает одного кода-образца.
 */
function minShortUrlVersion(): number {
  shortUrlVersion ??= encode(itemShortUrl("2".repeat(8)), { ecc: "M", border: 0 }).version;
  return shortUrlVersion;
}

/**
 * QR на ленте (решение 07.10 после живой печати на P750W, 12 мм). Модуль крупнее, чем у
 * версии 2, на узкой ленте не сделать (12 мм / 180 dpi — 2 точки), но полоса выше QR: версия 2
 * занимает 50 точек из 70. Свободную высоту отдаём коррекции ошибок — берём самую крупную
 * версию, которая с тем же модулем помещается в полосу и в потолок 25 мм; `qrPath` поднимает
 * коррекцию до максимума этой версии (12 мм: версия 4, уровень H — 66 точек, до 30 % кода).
 * null — QR на эту ленту не помещается (или ссылка длиннее, чем влезает).
 */
export function tapeQrSpec(model: PtouchModelKey, tape: TapeMm): TapeQrSpec | null {
  const m = PTOUCH_MODELS[model];
  const t = m?.tapes[tape];
  const moduleDots = qrModuleDots(model, tape);
  if (!m || !t || moduleDots === null) return null;
  const mmPerDot = 25.4 / m.dpi;
  const maxModules = Math.min(Math.floor(t.printDots / moduleDots), Math.floor(MAX_QR_MM / mmPerDot / moduleDots));
  const version = Math.min(40, Math.floor((maxModules - 17) / 4));
  if (version < minShortUrlVersion()) return null;
  return { version, modules: 17 + 4 * version, moduleDots, ecc: shortUrlEcc(version) };
}

/** Ленты модели, на которые раскладка кладёт QR (тот же источник, что у `tapeLayout`). */
export function qrTapeWidths(model: string): TapeMm[] {
  if (!isPtouchModel(model)) return [];
  return TAPE_WIDTHS.filter((w) => PTOUCH_MODELS[model].tapes[w] && tapeQrSpec(model, w) !== null);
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
  const spec = tapeQrSpec(model, tape);
  if (!m || !t || spec === null) return null;
  const mod = spec.moduleDots;

  const ptPerDot = 72 / m.dpi;
  const mmPerDot = 25.4 / m.dpi;
  const bandPt = t.printDots * ptPerDot;
  const capPt = MAX_TEXT_MM * MM;
  const wide = tape >= WIDE_TAPE_MM;
  const nameFontPt = showName && wide ? bandPt * NAME_SHARE : null;
  const base1 = Math.min(NUMBER_MAX_PT, bandPt * NUMBER_SHARE);
  const base2 = Math.min(NUMBER_MAX_PT, (bandPt * (nameFontPt === null ? TWO_LINES_NO_NAME_SHARE : NUMBER_SHARE)) / 2);

  const numberLinesOut: string[][] = [];
  const numberFontOut: number[] = [];
  let textPt = 0;
  for (const label of labels) {
    const n = layoutNumber(label.number, wide, base1, base2, capPt);
    numberLinesOut.push(n.lines);
    numberFontOut.push(n.font);
    textPt = Math.max(textPt, n.width);
    if (nameFontPt !== null && label.name) {
      const name = shortName(label.name, NAME_MAX_CHARS);
      textPt = Math.max(textPt, Math.min(capPt, nameWidthPt(name, nameFontPt)));
    }
  }

  // Вдоль ленты — целые точки принтера.
  const qrDots = spec.modules * mod;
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
    qr: {
      xPt: qrX * ptPerDot,
      yPt: qrY * ptPerDot,
      sizePt: qrDots * ptPerDot,
      moduleDots: mod,
      version: spec.version,
      modules: spec.modules,
      ecc: spec.ecc,
    },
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
  for (let max = NAME_MAX_CHARS; max >= 2; max--) {
    const s = shortName(name, max);
    if (nameWidthPt(s, font) <= g.text.widthPt + 1e-9) return s;
  }
  return "";
}
