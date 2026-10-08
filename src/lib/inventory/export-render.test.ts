// @vitest-environment node
// Сквозная сборка файлов: Excel Verzeichnis открывается и разделы на месте; PDF
// Verzeichnis и PDF наклеек собираются, листов столько, сколько говорит раскладка.
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { renderPdf } from "@/lib/reports/render/pdf";
import { renderXlsx } from "@/lib/reports/render/xlsx";
import { buildInventoryDocument, type ExportDocLabels } from "./export-rows-document";
import { exportSections, type ExportItem, type ExportLocation } from "./export-rows";
import { renderLabelSheet } from "./label-sheet-pdf";

const labels: ExportDocLabels = { category: (c) => `cat:${c}`, unit: (u) => `unit:${u}`, reason: (r) => `why:${r}` };
const locs: ExportLocation[] = [
  { id: "l1", kind: "location", label: "Zentrale", included: true, countStatus: "closed", countedOn: "2026-12-31" },
  { id: "l2", kind: "location", label: "Depot Süd", included: false, countStatus: null },
];
function item(id: string, over: Partial<ExportItem> = {}): ExportItem {
  return {
    id, inventory_number: `INV-0000${id}`, name: `Gerät ${id} äöü`, kind: "piece", category: "it", manufacturer: "Dell",
    model: "XPS", serial_number: "SN", place_id: "r1", place_label: "Zentrale · Büro", last_counted_on: "2026-12-31",
    purchased_on: "2025-03-04",
    unit_cost_net: 199.9, supplier: "Foo", invoice_number: "R1", quantity: 1, unit: "pcs", status: "active",
    disposed_on: null, disposal_reason: null, disposal_proceeds_net: null, ...over,
  };
}
const sections = exportSections(
  [item("1"), item("2", { status: "missing" })],
  [item("3", { status: "disposed", disposed_on: "2026-05-05", disposal_reason: "sold", disposal_proceeds_net: 50 })],
  2026,
  locs,
);

describe("Excel Verzeichnis", () => {
  it("открывается; листы — сводка, локации, активные, пропавшие, списанные, пояснения", async () => {
    const doc = buildInventoryDocument(sections, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await renderXlsx(doc)) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Überblick",
      "Standorte und Vollständigkeit",
      "Aktive Gegenstände",
      "Vermisst",
      "Ausgemustert 2026",
      "Hinweise",
    ]);
    // Цена за единицу — числом, а не текстом.
    const active = wb.getWorksheet("Aktive Gegenstände")!;
    const row = active.getRow(3); // 1 — заголовок раздела, 2 — шапка таблицы
    // Имена листов Excel не длиннее 31 знака; год Ausmusterung в имени уцелел.
    for (const w of wb.worksheets) expect(w.name.length).toBeLessThanOrEqual(31);
    expect(row.getCell(1).value).toBe("INV-00001");
    expect(row.getCell(8).value).toBe(199.9);
  });
});

describe("PDF", () => {
  it("Verzeichnis (узкий вариант) собирается", async () => {
    const doc = buildInventoryDocument(sections, { company: "ACME", today: "2027-02-03", labels, compact: true });
    const pdf = await PDFDocument.load(await renderPdf(doc, {}));
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it("наклейки: 30 штук со 22-й позиции 70×37 — три листа, один лист, если влезает", async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      inventory_number: `INV-${String(i + 1).padStart(5, "0")}`,
      name: "Laptop",
      qr_code: `KEPWABC${"23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[i]}`,
    }));
    const three = await PDFDocument.load(await renderLabelSheet({ items, company: "ACME", format: "70x37", start: 22 }));
    expect(three.getPageCount()).toBe(3);
    const one = await PDFDocument.load(await renderLabelSheet({ items: items.slice(0, 24), company: "ACME", format: "70x37", start: 1 }));
    expect(one.getPageCount()).toBe(1);
    // Размер страницы — A4.
    const { width, height } = one.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);
  }, 30000);
});
