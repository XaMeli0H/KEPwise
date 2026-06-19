// src/lib/export/workbook.ts — build a localized .xlsx workbook from tabular data.
import ExcelJS from "exceljs";

export type Cell = string | number | null | undefined;

export async function buildWorkbook(opts: {
  sheetName: string;
  headers: string[];
  rows: Cell[][];
}): Promise<ExcelJS.Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const ws = wb.addWorksheet(opts.sheetName.slice(0, 31)); // Excel sheet-name limit

  const head = ws.addRow(opts.headers);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };

  for (const r of opts.rows) ws.addRow(r.map((v) => v ?? ""));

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

  return wb.xlsx.writeBuffer();
}

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function xlsxResponse(buffer: ExcelJS.Buffer, filename: string): Response {
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
