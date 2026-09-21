// src/lib/fuel-audit/source-kind.ts — что за файл принесли: выписка или счёт.
//
// Отдельный модуль-лист, а не часть `providers/index.ts`, по одной причине: эту
// функцию спрашивает ЭКРАН загрузки, ещё до отправки файла — ему надо решить, какое
// действие звать. А `providers/index.ts` тянет за собой exceljs и pdfjs-dist, и
// импорт из него в клиентский компонент рискует уехать в браузерный бандл целиком.
// Разбор остаётся на сервере, а вопрос «какой это файл» — общий.
//
// `providers/index.ts` эту функцию реэкспортирует, поэтому серверный код её имя и
// адрес не менял.

export type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Что за файл принесли. По расширению И по типу: браузер иногда не ставит тип,
 * а расширение человек может переименовать — совпасть должно хотя бы одно.
 */
export function sourceKindOf(fileName: string, mimeType: string): StatementSourceKind | null {
  const name = fileName.toLowerCase();
  if (name.endsWith(".pdf") || mimeType === "application/pdf") return "invoice_pdf";
  if (name.endsWith(".xlsx") || mimeType === XLSX_MIME) return "umsatzliste_xlsx";
  return null;
}
