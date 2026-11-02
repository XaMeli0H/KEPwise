// src/lib/export/send.ts — один выход для выгрузок «листами»: Excel, CSV или PDF.
//
// Маршрут собирает листы один раз и не знает про формат: иначе каждый новый отчёт
// заводил бы свою ветку «если csv», и форматы разъезжались бы между отчётами.
import { buildCsv, csvResponse } from "./csv";
import { contentDisposition, exportFileName, fileDate, type ExportFileNameInput } from "./file-name";
import type { ExportFormat } from "./format";
import { buildWorkbook, xlsxResponse, type Cell, type SheetSpec } from "./workbook";
import { intlLocale } from "@/lib/i18n/datetime";
import { resolveLocale, tFormat } from "@/lib/i18n/messages";
import { buildSheetsPdf, pdfResponse, type PdfSheet } from "./pdf-table";

/** Omit по каждой ветке объединения: обычный Omit склеил бы ветки «дата / период / метка». */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export async function sendSheets(opts: {
  sheets: SheetSpec[];
  format: ExportFormat;
  /**
   * Имя без расширения — «Что – Фирма – Дата/период» (спек § 2); расширение
   * ставит формат. «Что» — на языке документа, как и сами листы.
   */
  file: DistributiveOmit<ExportFileNameInput, "ext">;
  /** Язык ДОКУМЕНТА (решение 54): в нём же пишутся числа CSV. */
  locale: string;
  /** Листы для PDF, если они отличаются от Excel (тон ячеек, пометка). */
  pdfSheets?: PdfSheet[];
  /** «Открыть» (02.11): PDF во вкладке (Content-Disposition inline), а не файлом. Только для PDF. */
  inline?: boolean;
}): Promise<Response> {
  const name = exportFileName({ ...opts.file, ext: opts.format } as ExportFileNameInput);
  if (opts.format === "pdf") {
    const locale = resolveLocale(opts.locale);
    const buffer = await buildSheetsPdf({
      title: opts.file.what,
      company: opts.file.company,
      when: fileWhen(opts.file),
      sheets: opts.pdfSheets ?? opts.sheets,
      pageLabel: (n, total) => tFormat(locale, "rptPageOf", { n, total }),
    });
    return pdfResponse(buffer, contentDisposition(name, { inline: opts.inline }));
  }
  if (opts.format === "csv") {
    // Числа в языке документа: «63,1» для немецкого и «63.1» для английского.
    // Группировку разрядов не ставим — пробел внутри числа ломает разбор в чужой программе.
    const num = (n: number) =>
      n.toLocaleString(intlLocale(opts.locale), { maximumFractionDigits: 4, useGrouping: false });
    return csvResponse(buildCsv({ sheets: opts.sheets }, num), name);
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

/** «Когда» для шапки PDF — то же, что в имени файла: дата, период или метка. */
function fileWhen(file: DistributiveOmit<ExportFileNameInput, "ext">): string {
  if ("label" in file && file.label) return file.label;
  if ("period" in file && file.period) {
    const { from, to } = file.period;
    return from === to ? fileDate(from) : `${fileDate(from)}–${fileDate(to)}`;
  }
  if ("date" in file && file.date) return fileDate(file.date);
  return "";
}
