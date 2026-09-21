import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { InvoiceVerifyError, parseHoyerInvoicePdf } from "./hoyer-invoice";
import { sourceKindOf } from "./index";

describe("parseHoyerInvoicePdf", () => {
  it("отдаёт строки, готовые к записи: минуты, литры числом, деньги строками", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.invoiceNo).toBe("D900001");
    expect(inv.sourceKind).toBe("invoice_pdf");
    expect(inv.rows).toHaveLength(4);
    expect(inv.rows[0]).toMatchObject({
      cardNumber: "482682", occurredLocal: "2026-09-03T16:27", liters: 48.05,
      product: "diesel", stationRaw: "Großbeeren",
      docNetPrice: "1.9134", docNetAmount: "91.94", docGrossAmount: "109.41", docVatRate: "19.00",
    });
  });

  it("AdBlue не смешивается с дизелем", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.rows.find((r) => r.product === "adblue")?.liters).toBe(9);
    expect(inv.litersByProduct).toEqual({ diesel: "150.19", adblue: "9.00" });
  });

  it("сборы не заправки, но попадают в итог сборов", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.rows.every((r) => r.liters > 0)).toBe(true);
    expect(inv.feeTotal).toBe("2.00");
  });

  it("период документа и итоги", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.docPeriodFrom).toBe("2026-09-03");
    expect(inv.docPeriodTo).toBe("2026-09-09");
    expect(inv.totals).toEqual({ net: "297.25", vat: "56.48", gross: "353.73" });
  });
});

describe("sourceKindOf", () => {
  it("по расширению и типу файла", () => {
    expect(sourceKindOf("D900001.pdf", "application/pdf")).toBe("invoice_pdf");
    expect(sourceKindOf("liste.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("umsatzliste_xlsx");
    expect(sourceKindOf("scan.jpg", "image/jpeg")).toBeNull();
  });
});
