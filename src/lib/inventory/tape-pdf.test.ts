// @vitest-environment node
// Сквозная сборка PDF ленты: страница на вещь, все страницы одного размера — по раскладке.
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { tapeLayout } from "./tape-layout";
import { renderTapeLabels, type TapeItem } from "./tape-pdf";

const items: TapeItem[] = [
  { id: "1", inventory_number: "INV-00001", name: "Bohrmaschine Makita mit Koffer", qr_code: "ABCDEFGH" },
  { id: "2", inventory_number: "BÜRO-ABTEILUNG-2024-0042-ÄÖÜ-LANGE-NUMM", name: "Bürostuhl ergonomisch", qr_code: "23456789" },
];

describe("renderTapeLabels", () => {
  it("P750W, 24 мм: страница на вещь, размер — длина пачки × ширина ленты", async () => {
    const g = tapeLayout("PT-P750W", 24, items.map((i) => ({ number: i.inventory_number, name: i.name })), true)!;
    const pdf = await PDFDocument.load(
      await renderTapeLabels({ items, model: "PT-P750W", tape: 24, showName: true, company: "ACME" }),
    );
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      const { width, height } = page.getSize();
      expect(width).toBeCloseTo(g.pageWidthPt, 1);
      expect(height).toBeCloseTo(24 * (72 / 25.4), 1);
    }
    expect(pdf.getSubject()).toBe("Brother PT-P750W, 24 mm — Drucken in 100 %, ohne Drehung");
  }, 30000);

  it("лента без места под QR — отказ с кодом", async () => {
    await expect(renderTapeLabels({ items, model: "PT-P750W", tape: 6, showName: false, company: "ACME" })).rejects.toThrow(
      "invLblErrTapeNoQr",
    );
  });
});
