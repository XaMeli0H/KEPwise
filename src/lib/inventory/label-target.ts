// Куда печатать наклейки «Инвентаря» PDF-файлом: только лист A4 (спек
// 2026-10-07-ptouch-labels § 8). Ленту Brother P-touch печатают картинками для приложения
// Brother (маршрут png), не PDF: тело с target «tape» — негодное. Чистый разбор тела
// запроса — без сессии и базы.
import { isLabelFormat, type LabelFormat } from "./label-sheet";

export type LabelTarget = { kind: "sheet"; format: LabelFormat; start: number; frame: boolean };

function sheet(src: { format?: unknown; start?: unknown; frame?: unknown }): LabelTarget | null {
  if (!isLabelFormat(src.format)) return null;
  const start = typeof src.start === "number" && Number.isInteger(src.start) ? src.start : 1;
  return { kind: "sheet", format: src.format, start, frame: src.frame === true };
}

/** Старое тело без target → sheet из format/start/frame. null — негодное тело (и лента). */
export function parseLabelTarget(body: unknown): LabelTarget | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { target?: unknown; format?: unknown; start?: unknown; frame?: unknown };
  if (b.target === undefined) return sheet(b);
  const t = b.target;
  if (!t || typeof t !== "object") return null;
  const target = t as { kind?: unknown };
  if (target.kind === "sheet") return sheet(t as { format?: unknown; start?: unknown; frame?: unknown });
  return null;
}

/**
 * `?add=printer` на /inventory/labels — пришли из листа печати по «Добавить» (принтеров
 * нет): блок «Принтеры фирмы» открыт с формой добавления. Только с правом правки и не для
 * наблюдателя провайдера; иначе параметр молча игнорируется.
 */
export function wantsPrinterForm(add: unknown, opts: { canEdit: boolean; observer: boolean }): boolean {
  return add === "printer" && opts.canEdit && !opts.observer;
}
