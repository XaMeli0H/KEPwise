// Каталог принтеров Brother P-touch для наклеек «Инвентаря» (спек 2026-10-07-ptouch-labels, § 3).
//
// Цифры — только из официальных Raster Command Reference от Brother:
//   PT-E550W / P750W / P710BT:
//     https://download.brother.com/welcome/docp100064/cv_pte550wp750wp710bt_eng_raster_102.pdf
//   PT-P900W / P950NW / P910BT (документ общий с PT-P900):
//     https://download.brother.com/welcome/docp100407/cv_ptp900_eng_raster_102.pdf
// Другую модель добавляем одной строкой, но только после сверки с её Raster Reference.
// Ленту печатают ТОЛЬКО с телефона картинками через приложение Brother (решение владельца
// 07.10: PDF с компьютера macOS/AirPrint пересчитывал, QR расплывался). Поэтому в каталоге
// лишь модели, которые видит приложение: PT-P900 (только USB) убран — его профиль из базы
// экран покажет «не поддерживается».
// Чистый модуль: работает и на сервере, и в браузере.

export type PtouchModelKey =
  | "PT-E550W"
  | "PT-P750W"
  | "PT-P710BT"
  | "PT-P900W"
  | "PT-P950NW"
  | "PT-P910BT";

export type TapeMm = 3.5 | 6 | 9 | 12 | 18 | 24 | 36;

export const TAPE_WIDTHS: readonly TapeMm[] = [3.5, 6, 9, 12, 18, 24, 36];

/**
 * Наклеек на одной картинке-ленте для приложения Brother (tape-png.ts): длиннее ленту
 * неудобно резать и клеить. Здесь, а не в tape-png.ts, — константу читает и браузер.
 */
export const TAPE_STRIP_MAX = 10;

export interface PtouchModel {
  key: PtouchModelKey;
  dpi: 180 | 360;
  /** Минимальная длина отрезка, мм: короче наклейка не выйдет, лента всё равно отмотается. */
  minFeedMm: number;
  /** Печатная область поперёк ленты и её отступ от края, в точках принтера. */
  tapes: Partial<Record<TapeMm, { printDots: number; offsetDots: number }>>;
}

type TapeTable = PtouchModel["tapes"];

/** 180 dpi: печатная область (3,5…24 мм) и смещения 0/5/7/7/8/21. */
const TAPES_180: TapeTable = {
  3.5: { printDots: 24, offsetDots: 0 },
  6: { printDots: 32, offsetDots: 5 },
  9: { printDots: 50, offsetDots: 7 },
  12: { printDots: 70, offsetDots: 7 },
  18: { printDots: 112, offsetDots: 8 },
  24: { printDots: 128, offsetDots: 21 },
};

/** 360 dpi: печатная область (3,5…36 мм) и смещения 0/10/11/10/11/10/29. */
const TAPES_360: TapeTable = {
  3.5: { printDots: 48, offsetDots: 0 },
  6: { printDots: 64, offsetDots: 10 },
  9: { printDots: 106, offsetDots: 11 },
  12: { printDots: 150, offsetDots: 10 },
  18: { printDots: 234, offsetDots: 11 },
  24: { printDots: 320, offsetDots: 10 },
  36: { printDots: 454, offsetDots: 29 },
};

function model(key: PtouchModelKey, dpi: 180 | 360): PtouchModel {
  return {
    key,
    dpi,
    minFeedMm: dpi === 180 ? 24.5 : 27,
    tapes: dpi === 180 ? TAPES_180 : TAPES_360,
  };
}

export const PTOUCH_MODELS: Record<PtouchModelKey, PtouchModel> = {
  "PT-E550W": model("PT-E550W", 180),
  "PT-P750W": model("PT-P750W", 180),
  "PT-P710BT": model("PT-P710BT", 180),
  "PT-P900W": model("PT-P900W", 360),
  "PT-P950NW": model("PT-P950NW", 360),
  "PT-P910BT": model("PT-P910BT", 360),
};

export const PTOUCH_MODEL_KEYS = Object.keys(PTOUCH_MODELS) as readonly PtouchModelKey[];

export function isPtouchModel(v: unknown): v is PtouchModelKey {
  return typeof v === "string" && Object.hasOwn(PTOUCH_MODELS, v);
}

export function isTapeMm(v: unknown): v is TapeMm {
  return typeof v === "number" && (TAPE_WIDTHS as readonly number[]).includes(v);
}

/** Модулей в QR короткой ссылки (версия 2, спек § 4). */
const QR_MODULES = 25;
/** Модуль QR не меньше 0,25 мм: тоньше камера телефона код не читает. */
const MIN_MODULE_MM = 0.25;
/** Крупнее 25 мм QR на наклейке не нужен (потолок и для версии QR на ленте — tape-layout.ts). */
export const MAX_QR_MM = 25;

/**
 * Точек на модуль QR из 25 модулей (версия 2) или null, если QR не помещается (модуль < 0,25 мм).
 * Потолок QR — 25 мм. Версию на ленте подбирает `tapeQrSpec` (tape-layout.ts): модуль этот же,
 * а свободную высоту полосы занимает версия побольше.
 */
export function qrModuleDots(model: PtouchModelKey, tape: TapeMm): number | null {
  const m = PTOUCH_MODELS[model];
  const t = m?.tapes[tape];
  if (!t) return null;
  const mmPerDot = 25.4 / m.dpi;
  const minDots = Math.ceil(MIN_MODULE_MM / mmPerDot);
  const fit = Math.floor(t.printDots / QR_MODULES);
  const cap = Math.floor(MAX_QR_MM / mmPerDot / QR_MODULES);
  const dots = Math.min(fit, cap);
  return dots >= minDots ? dots : null;
}

/** null — годится; иначе ключ i18n: invLblErrModel | invLblErrTape | invLblErrTapeNoQr. */
export function tapeProblem(model: string, tape: number): string | null {
  if (!isPtouchModel(model)) return "invLblErrModel";
  if (!isTapeMm(tape) || !PTOUCH_MODELS[model].tapes[tape]) return "invLblErrTape";
  if (qrModuleDots(model, tape) === null) return "invLblErrTapeNoQr";
  return null;
}

/**
 * Модуль QR мельче этого печатается, но читается ненадёжно: края расплываются, потёртая
 * наклейка со временем перестаёт сканироваться (живая печать P750W на 12 мм, 07.10).
 * Порог — по физическому размеру модуля, а не по ширине ленты: у 360 dpi на 12 мм модуль
 * 6 точек ≈ 0,42 мм, и подсказка там не нужна.
 */
const RELIABLE_MODULE_MM = 0.35;

/**
 * Мелкий QR на этой ленте: точек и мм на модуль, плюс модуль на 24 мм той же модели — для
 * сравнения в справке. null — модуль достаточно крупный или QR не помещается вовсе.
 */
export function smallQrModule(
  model: string,
  tape: number,
): { dots: number; moduleMm: number; wideMm: number } | null {
  if (!isPtouchModel(model) || !isTapeMm(tape)) return null;
  const dots = qrModuleDots(model, tape);
  if (dots === null) return null;
  const mmPerDot = 25.4 / PTOUCH_MODELS[model].dpi;
  const moduleMm = dots * mmPerDot;
  if (moduleMm >= RELIABLE_MODULE_MM) return null;
  const wideMm = (qrModuleDots(model, 24) ?? dots) * mmPerDot;
  return { dots, moduleMm, wideMm };
}
