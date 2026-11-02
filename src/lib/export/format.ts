// src/lib/export/format.ts — формат выгружаемого файла.
//
// Отдельный крошечный модуль, потому что тип нужен и серверу (маршрут собирает
// файл), и клиенту (экран выбора): тянуть ради него `send.ts` в браузер значило бы
// тянуть за собой exceljs.
export type ExportFormat = "xlsx" | "csv" | "pdf";

export const EXPORT_FORMATS: ExportFormat[] = ["xlsx", "csv", "pdf"];

export function parseExportFormat(raw: string | null | undefined): ExportFormat {
  return raw === "csv" || raw === "pdf" ? raw : "xlsx";
}

/**
 * «Открыть» (02.11): `&view=1` — тот же PDF, но во вкладке (Content-Disposition
 * inline), а не файлом. Для Excel и CSV флага нет: их браузер показать не может.
 */
export function exportInline(params: URLSearchParams, format: ExportFormat | "xlsx" | "pdf"): boolean {
  return format === "pdf" && params.get("view") === "1";
}

/**
 * PDF — лист для чтения и печати (02.10). У выгрузок без периода (вся история)
 * он берёт только текущий год: через пару лет «всё время» — это десятки страниц
 * (решение владельца 02.10). Excel и CSV — по-прежнему за всё время.
 */
export function pdfYearStart(today: string): string {
  return `${today.slice(0, 4)}-01-01`;
}

/** 31 декабря того же года — правая граница PDF отпусков (план на год вперёд). */
export function pdfYearEnd(today: string): string {
  return `${today.slice(0, 4)}-12-31`;
}

/**
 * Событие (жалоба, ремонт) в PDF года: дата внутри [1 января; сегодня] — или
 * запись ещё не закрыта. Открытую декабрьскую жалобу в январе прятать нельзя:
 * распечатку «что висит» берут как раз ради неё (/qa 02.10).
 */
export function keepInPdfYear(date: string | null | undefined, today: string, open = false): boolean {
  if (open) return true;
  const d = String(date ?? "").slice(0, 10);
  return d >= pdfYearStart(today) && d <= today;
}

/**
 * Отсутствие в PDF года: пересекается с [1 января; 31 декабря]. Строка без дат —
 * пометка («больничные провайдеру не видны»), она остаётся всегда: файл без неё
 * выглядел бы полным (/qa 02.10).
 */
export function overlapsPdfYear(starts: string | null | undefined, ends: string | null | undefined, today: string): boolean {
  if (!starts && !ends) return true;
  return String(ends ?? starts) >= pdfYearStart(today) && String(starts ?? ends) <= pdfYearEnd(today);
}
