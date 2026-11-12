// src/lib/export/workbook.ts — build a localized .xlsx workbook from tabular data.
import ExcelJS from "exceljs";
import { contentDisposition } from "./file-name";

export type Cell = string | number | null | undefined;

export type SheetSpec = {
  sheetName: string;
  headers: string[];
  rows: Cell[][];
  /**
   * Номера колонок (с нуля), где строка «ГГГГ-ММ-ДД» уходит в Excel настоящей датой
   * (фильтр и сортировка по датам, а не по тексту). Остальные форматы файла видят строку.
   */
  dateColumns?: number[];
  /**
   * Строки под таблицей (итог, пояснение): через одну пустую строку, каждая объединена по
   * всем колонкам листа и НЕ входит в автоширину — иначе длинный текст раздувает первую
   * колонку до потолка. Только для Excel: CSV их не знает (выгрузка передач машин CSV не
   * отдаёт), поэтому поддержки в csv.ts нет.
   */
  footer?: string[];
};

function addSheet(wb: ExcelJS.Workbook, spec: SheetSpec): void {
  const ws = wb.addWorksheet(spec.sheetName.slice(0, 31)); // Excel sheet-name limit

  const head = ws.addRow(spec.headers);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };

  const dateCols = new Set(spec.dateColumns ?? []);
  for (const r of spec.rows) {
    ws.addRow(
      r.map((v, i) => {
        if (dateCols.has(i) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`);
        return v ?? "";
      }),
    );
  }
  for (const i of dateCols) ws.getColumn(i + 1).numFmt = "dd.mm.yyyy";

  // Auto-size columns to their longest cell (capped).
  ws.columns.forEach((col) => {
    let max = 10;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      // Дата — «dd.mm.yyyy» (10 знаков), а не длинная запись Date.
      const len = cell.value instanceof Date ? 10 : String(cell.value ?? "").length;
      if (len > max) max = len;
    });
    col.width = Math.min(max + 2, 60);
  });
  if (spec.footer?.length) {
    const cols = Math.max(spec.headers.length, 1);
    ws.addRow([]);
    for (const line of spec.footer) {
      const row = ws.addRow([line]);
      ws.mergeCells(row.number, 1, row.number, cols);
      row.getCell(1).alignment = { wrapText: true, vertical: "top" };
    }
  }
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

/**
 * Single-sheet call (original shape, used by fuel/complaints/scheduling/maintenance
 * exports) or multi-sheet call via `sheets: SheetSpec[]` (PQ-KEP export по секциям
 * анкеты). Both shapes share the same per-sheet rendering (addSheet above).
 */
export async function buildWorkbook(
  opts: SheetSpec | { sheets: SheetSpec[] },
): Promise<ExcelJS.Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const sheets = "sheets" in opts ? opts.sheets : [opts];
  for (const sheet of sheets) addSheet(wb, sheet);
  return wb.xlsx.writeBuffer();
}

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function xlsxResponse(
  buffer: ExcelJS.Buffer | Buffer,
  filename: string,
): Response {
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": XLSX_MIME,
      // Имя — через помощник: UTF-8 в filename*, ASCII-замена в filename (П14).
      "Content-Disposition": contentDisposition(filename),
      // Данные фирмы: ни общий прокси, ни браузер копию не держат. Заодно повторное
      // скачивание обязано дойти до сервера — иначе оно не попадёт в журнал выгрузок,
      // а журнал и есть доказательство того, кто и что выгружал (HGB).
      "Cache-Control": "private, no-store",
    },
  });
}
