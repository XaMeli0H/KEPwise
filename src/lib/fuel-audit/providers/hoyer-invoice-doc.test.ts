import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages, type TextPage } from "./hoyer-invoice-text";
import { CreditNoteError, InvoiceLayoutError, buildInvoiceDoc } from "./hoyer-invoice-doc";

const doc = async () => buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));

describe("buildInvoiceDoc", () => {
  it("шапка документа: номер, партнёр, дата", async () => {
    const d = await doc();
    expect(d.invoiceNo).toBe("D900001");
    expect(d.partnerNo).toBe("925131");
    expect(d.invoiceDate).toBe("2026-09-15");
    expect(d.pages).toBe(2);
  });

  it("блоки карт со своими строками и подытогами", async () => {
    const d = await doc();
    expect(d.blocks.map((b) => b.card)).toEqual(["482682", "482922", "482924"]);
    expect(d.blocks[0].rows).toHaveLength(2);
    expect(d.blocks[0].subtotals).toEqual([
      { productRaw: "Diesel", liters: 104_390_000n, net: 199_740_000n, gross: 237_690_000n },
    ]);
    expect(d.blocks[0].cardTotal).toEqual({ net: 199_740_000n, gross: 237_690_000n });
  });

  it("строка заправки разобрана по колонкам, включая обе записи единицы", async () => {
    const d = await doc();
    const first = d.blocks[0].rows[0];
    expect(first).toMatchObject({
      date: "2026-09-03", time: "16:27", stationRaw: "Großbeeren", productRaw: "Diesel",
      unitRaw: "Liter", liters: 48_050_000n, netPrice: 1_913_400n, vatRate: 19_000_000n,
      net: 91_940_000n, gross: 109_410_000n,
    });
    expect(d.blocks[1].rows[0].unitRaw).toBe("l");
  });

  it("строка сбора не заправка: без литров, в fees, а не в rows", async () => {
    const d = await doc();
    const block = d.blocks.find((b) => b.card === "482924")!;
    expect(block.rows).toHaveLength(1);
    expect(block.fees).toHaveLength(1);
    expect(block.fees[0]).toMatchObject({ net: 2_000_000n, gross: 2_380_000n });
  });

  it("перенос страницы и итоги документа", async () => {
    const d = await doc();
    expect(d.carries).toEqual([{ page: 2, net: 287_600_000n, gross: 342_250_000n }]);
    expect(d.totals).toEqual({ net: 297_250_000n, vat: 56_480_000n, gross: 353_730_000n });
  });

  it("товарные группы — все строки Warengruppensummen", async () => {
    const d = await doc();
    expect(d.groups).toEqual([
      { code: "3", nameRaw: "DIESEL", liters: 150_190_000n, net: 287_600_000n, gross: 342_250_000n },
      { code: "4", nameRaw: "ADBLUE", liters: 9_000_000n, net: 7_650_000n, gross: 9_100_000n },
    ]);
  });

  it("период документа — крайние даты строк, а не календарь", async () => {
    const d = await doc();
    expect(d.docPeriodFrom).toBe("2026-09-03");
    expect(d.docPeriodTo).toBe("2026-09-09");
  });

  it("корректировочный счёт отклоняется по имени", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Stornorechnung" }] },
      { y: 780, cells: [{ x: 45, s: "Rechnungs-Nr. D900002" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(CreditNoteError);
  });

  it("незнакомая шапка — отказ с перечнем ожидаемых колонок", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Rechnungs-Nr. D900003" }] },
      { y: 545, cells: [{ x: 45, s: "Datum" }, { x: 90, s: "Menge" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(InvoiceLayoutError);
  });
});
