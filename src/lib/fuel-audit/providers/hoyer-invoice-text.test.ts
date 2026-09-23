import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { NoTextLayerError, PdfUnreadableError, readInvoiceTextPages } from "./hoyer-invoice-text";

describe("readInvoiceTextPages", () => {
  it("две страницы опоры, строки сверху вниз, ячейки слева направо", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    expect(pages).toHaveLength(2);
    const ys = pages[0].rows.map((r) => r.y);
    expect([...ys].sort((a, b) => b - a)).toEqual(ys);
    for (const row of pages[0].rows) {
      const xs = row.cells.map((c) => c.x);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    }
  });

  it("ячейки строки заправки НЕ склеены — каждая своим элементом", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    const row = pages[0].rows.find((r) => r.cells[0]?.s === "03.09.26");
    expect(row).toBeDefined();
    expect(row!.cells.map((c) => c.s)).toEqual([
      "03.09.26", "16:27", "Großbeeren", "Diesel", "48,05", "Liter",
      "1,9134", "2,2769", "19,00", "91,94", "109,41",
    ]);
  });

  it("шапка таблицы на месте — по ней калибруются колонки", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    const head = pages[0].rows.find((r) => r.cells[0]?.s === "Datum");
    expect(head!.cells.map((c) => c.s)).toEqual([
      "Datum", "Zeit", "Tankstelle", "Bezeichnung", "Menge", "EP-netto",
      "EP-brutto", "Mwst", "Netto", "Brutto",
    ]);
  });

  it("PDF без текстового слоя — NoTextLayerError, а не пустой разбор", async () => {
    // Минимальный PDF из одной пустой страницы: текста нет вовсе.
    const empty = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n" +
      "trailer\n<< /Size 4 /Root 1 0 R >>\n%%EOF\n", "latin1");
    await expect(readInvoiceTextPages(empty)).rejects.toBeInstanceOf(NoTextLayerError);
  });

  it("не PDF вовсе — файл не открылся, и это отдельный отказ (23.09)", async () => {
    await expect(readInvoiceTextPages(Buffer.from("это не pdf"))).rejects.toBeInstanceOf(PdfUnreadableError);
  });
});
