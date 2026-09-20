// src/lib/export/send.ts — один выход для выгрузок «листами»: Excel или CSV.
//
// Маршрут собирает листы один раз и не знает про формат: иначе каждый новый отчёт
// заводил бы свою ветку «если csv», и форматы разъезжались бы между отчётами.
import { buildCsv, csvResponse } from "./csv";
import { companyFileName } from "./file-name";
import type { ExportFormat } from "./format";
import { buildWorkbook, xlsxResponse, type Cell, type SheetSpec } from "./workbook";
import { intlLocale } from "@/lib/i18n/datetime";

export async function sendSheets(opts: {
  sheets: SheetSpec[];
  format: ExportFormat;
  orgName: string;
  /** Имя файла без фирмы и расширения: «fuel-audit-2026-09-01_2026-09-15». */
  base: string;
  /** Язык ДОКУМЕНТА (решение 54): в нём же пишутся числа CSV. */
  locale: string;
}): Promise<Response> {
  const name = companyFileName(opts.orgName, opts.base);
  if (opts.format === "csv") {
    // Числа в языке документа: «63,1» для немецкого и «63.1» для английского.
    // Группировку разрядов не ставим — пробел внутри числа ломает разбор в чужой программе.
    const num = (n: number) =>
      n.toLocaleString(intlLocale(opts.locale), { maximumFractionDigits: 4, useGrouping: false });
    return csvResponse(buildCsv({ sheets: opts.sheets }, num), name.replace(/\.xlsx$/, ".csv"));
  }
  return xlsxResponse(await buildWorkbook({ sheets: opts.sheets }), name);
}

/**
 * Лист без строк — заголовки плюс одна честная строка «за этот период данных нет».
 * Пустой лист читается как «отчёт сломался», а пятисотка вместо файла — тем более:
 * за половину месяца без единой заправки человек обязан получить файл, а не ошибку.
 */
export function withEmptyNote<T extends { headers: string[]; rows: Cell[][] }>(sheet: T, note: string): T {
  if (sheet.rows.length > 0) return sheet;
  const tail: Cell[] = Array.from({ length: Math.max(sheet.headers.length - 1, 0) }, () => null);
  return { ...sheet, rows: [[note, ...tail]] } as T;
}
