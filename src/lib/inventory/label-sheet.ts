// Раскладка наклеек на листе A4 (спек 9, п. 3). Чистая геометрия в пунктах PDF
// (1 pt = 1/72 дюйма): размеры считаются из миллиметров, сетка центрируется на
// листе. Начало координат — левый верхний угол страницы, y растёт вниз.
//
// ВНИМАНИЕ: поля — расчётные, из размера листа и наклейки. Реальные листы Avery
// и аналоги различаются на миллиметр-два, поэтому перед выпуском раскладку
// сверяют на живом листе (пометка «сверить на живом листе» стоит и в PDF).

const MM = 72 / 25.4;
/** Лист A4, пункты. */
export const A4 = { width: 210 * MM, height: 297 * MM } as const;

export type LabelFormat = "70x37" | "48x25";

export interface LabelFormatSpec {
  /** Ключ в URL и форме. */
  key: LabelFormat;
  cols: number;
  rows: number;
  /** Размер наклейки, пункты. */
  width: number;
  height: number;
  /** Подпись для человека: «70 × 37 мм». */
  caption: string;
  /** Отступ сетки от левого и верхнего краёв листа, пункты. */
  marginX: number;
  marginY: number;
}

function spec(key: LabelFormat, cols: number, rows: number, wMm: number, hMm: number, caption: string): LabelFormatSpec {
  const width = wMm * MM;
  const height = hMm * MM;
  return {
    key,
    cols,
    rows,
    width,
    height,
    caption,
    // Сетка по центру листа: остаток делится поровну.
    marginX: (A4.width - cols * width) / 2,
    marginY: (A4.height - rows * height) / 2,
  };
}

export const LABEL_FORMATS: Record<LabelFormat, LabelFormatSpec> = {
  // 3×8 = 24: 70 × 37 мм — на всю ширину листа, без боковых полей.
  "70x37": spec("70x37", 3, 8, 70, 37, "70 × 37 mm"),
  // 4×11 = 44: 48,5 × 25,4 мм.
  "48x25": spec("48x25", 4, 11, 48.5, 25.4, "48,5 × 25,4 mm"),
};

export const LABEL_FORMAT_KEYS = Object.keys(LABEL_FORMATS) as LabelFormat[];

export function isLabelFormat(v: unknown): v is LabelFormat {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(LABEL_FORMATS, v);
}

export function labelFormat(format: LabelFormat): LabelFormatSpec {
  return LABEL_FORMATS[format];
}

export function labelsPerPage(format: LabelFormat): number {
  const f = LABEL_FORMATS[format];
  return f.cols * f.rows;
}

export interface LabelPlacement {
  /** Номер листа в PDF, с 0. */
  page: number;
  /** Левый верхний угол наклейки, пункты. */
  x: number;
  y: number;
}

/**
 * Куда встаёт каждая из `count` наклеек. `start` — позиция на ПЕРВОМ листе
 * (с 1, слева направо и сверху вниз): так допечатывают начатый лист, где
 * первые наклейки уже сняты. Негодная позиция — как 1. Дальше листы полные.
 */
export function labelLayout(format: LabelFormat, count: number, start: number): LabelPlacement[] {
  const f = LABEL_FORMATS[format];
  const perPage = f.cols * f.rows;
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const first = Number.isInteger(start) && start >= 1 && start <= perPage ? start - 1 : 0;
  const out: LabelPlacement[] = [];
  for (let i = 0; i < n; i++) {
    const slot = first + i;
    const page = Math.floor(slot / perPage);
    const inPage = slot % perPage;
    out.push({
      page,
      x: f.marginX + (inPage % f.cols) * f.width,
      y: f.marginY + Math.floor(inPage / f.cols) * f.height,
    });
  }
  return out;
}
