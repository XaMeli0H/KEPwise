// src/lib/export/workbook.ts — build a localized .xlsx workbook from tabular data.
import ExcelJS from "exceljs";
import { contentDisposition } from "./file-name";

export type Cell = string | number | null | undefined;

export type SheetSpec = { sheetName: string; headers: string[]; rows: Cell[][] };

function addSheet(wb: ExcelJS.Workbook, spec: SheetSpec): void {
  const ws = wb.addWorksheet(spec.sheetName.slice(0, 31)); // Excel sheet-name limit

  const head = ws.addRow(spec.headers);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };

  for (const r of spec.rows) ws.addRow(r.map((v) => v ?? ""));

  // Auto-size columns to their longest cell (capped).
  ws.columns.forEach((col) => {
    let max = 10;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? "").length;
      if (len > max) max = len;
    });
    col.width = Math.min(max + 2, 60);
  });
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
