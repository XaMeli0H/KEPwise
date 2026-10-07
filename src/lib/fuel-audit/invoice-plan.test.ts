// src/lib/fuel-audit/invoice-plan.test.ts
import { describe, expect, it } from "vitest";
import { txKey } from "./normalize";
import { planInvoice } from "./invoice-plan";
import type { ParsedInvoice, ParsedInvoiceRow } from "./providers";

const row = (over: Partial<ParsedInvoiceRow> = {}): ParsedInvoiceRow => ({
  row: 1, cardNumber: "482682", cardLabel: "", occurredLocal: "2026-09-03T16:27",
  liters: 48.05, product: "diesel", productRaw: "Diesel", stationRaw: "Großbeeren",
  docNetPrice: "1.9134", docNetAmount: "91.94", docGrossAmount: "109.41", docVatRate: "19.00",
  ...over,
});
const invoice = (rows: ParsedInvoiceRow[]): ParsedInvoice => ({
  provider: "hoyer", sourceKind: "invoice_pdf", invoiceNo: "D900001", invoiceDate: "2026-09-15",
  docPeriodFrom: "2026-09-03", docPeriodTo: "2026-09-09", rows, feeTotal: "2.00",
  totals: { net: "298.10", vat: "56.64", gross: "354.74" }, litersByProduct: { diesel: "150.19" },
  checkNotes: [],
});
const card = { provider: "hoyer", card_number: "482682", status: "active" as const, current_holder_id: "e1" };
const noOverlap = { hasStatementInPeriod: false };

describe("planInvoice", () => {
  it("незнакомая строка — новая, знакомая — на подтверждение, а не пропуск", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(
      invoice([row(), row({ row: 2, occurredLocal: "2026-09-08T16:02", liters: 56.34 })]),
      new Set([known]), [card], new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(plan.newRows.map((r) => r.row)).toEqual([2]);
    expect(plan.confirmRows.map((c) => c.row.row)).toEqual([1]);
  });

  it("период — КАЛЕНДАРНАЯ половина, даты документа хранятся отдельно", () => {
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap, null);
    expect(plan.periodFrom).toBe("2026-09-01");
    expect(plan.periodTo).toBe("2026-09-15");
    expect(plan.docPeriodFrom).toBe("2026-09-03");
    expect(plan.docPeriodTo).toBe("2026-09-09");
  });

  it("незнакомые карты и карты без держателя перечислены отдельно", () => {
    const plan = planInvoice(
      invoice([row(), row({ row: 2, cardNumber: "999111" })]),
      new Set(), [{ ...card, current_holder_id: null }], new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(plan.unknownCards).toEqual([{ cardNumber: "999111", label: "", count: 1 }]);
    expect(plan.cardsWithoutHolder).toEqual([{ cardNumber: "482682", label: "", count: 1 }]);
  });

  // Счёт второй фирмы: «Karte: 482856  2642290», карта заведена под 2642290 (07.10).
  it("карта по второму значению: предпросмотр видит её, как привязка", () => {
    const plan = planInvoice(
      invoice([row({ cardNumber: "482856", cardLabel: "2642290" }), row({ row: 2, cardNumber: "482858", cardLabel: "2650078" })]),
      new Set(), [{ ...card, card_number: "2642290" }, { ...card, card_number: "2650078", current_holder_id: null }],
      new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(plan.unknownCards).toEqual([]);
    expect(plan.cardsWithoutHolder).toEqual([{ cardNumber: "482858", label: "2650078", count: 1 }]);
  });

  it("держатель — на ДЕНЬ заправки, а не сейчас: карта вернулась на базу после периода счёта", () => {
    // 05.10, BRO Logistik: карта 489485 выдана 14.09, возвращена 01.10. Счёт за 16–30.09
    // называл её «без держателя», хотя привязка (resolve.ts) отдала заправки водителю.
    const handovers = [
      { card_id: "c1", action: "issued" as const, employee_id: "illia", occurred_on: "2026-09-14", created_at: "2026-09-14T08:00:00Z" },
      { card_id: "c1", action: "returned" as const, employee_id: "illia", occurred_on: "2026-10-01", created_at: "2026-10-01T08:00:00Z" },
    ];
    const returned = { ...card, id: "c1", current_holder_id: null, handovers };
    const during = planInvoice(
      invoice([row({ occurredLocal: "2026-09-20T10:00" }), row({ row: 2, occurredLocal: "2026-09-30T23:50" })]),
      new Set(), [returned], new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(during.cardsWithoutHolder).toEqual([]);

    // До выдачи держателя и правда не было — тут предупреждение честное.
    const before = planInvoice(invoice([row({ occurredLocal: "2026-09-11T09:43" })]), new Set(), [returned], new Set(["Großbeeren"]), noOverlap, null);
    expect(before.cardsWithoutHolder).toEqual([{ cardNumber: "482682", label: "", count: 1 }]);

    // И наоборот: держатель есть сейчас, а в день заправки карты у него ещё не было.
    const issuedLater = { ...card, id: "c1", current_holder_id: "illia", handovers: [handovers[0]] };
    const early = planInvoice(invoice([row({ occurredLocal: "2026-09-03T09:55" })]), new Set(), [issuedLater], new Set(["Großbeeren"]), noOverlap, null);
    expect(early.cardsWithoutHolder).toEqual([{ cardNumber: "482682", label: "", count: 1 }]);
  });

  it("новые станции — как напечатано, без разбора адреса", () => {
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(), noOverlap, null);
    expect(plan.newStations).toEqual(["Großbeeren"]);
  });

  it("ноль новых строк для счёта — нормально, а не отказ", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(invoice([row()]), new Set([known]), [card], new Set(["Großbeeren"]), noOverlap, null);
    expect(plan.newRows).toHaveLength(0);
    expect(plan.confirmRows).toHaveLength(1);
    expect(plan.rowsTotal).toBe(1);
  });

  it("период пересекается с выпиской, а знакомых строк ноль — предупреждение", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]),
      { hasStatementInPeriod: true }, null,
    );
    expect(plan.overlapWarning).toBe(true);
  });

  it("совпали хотя бы частично — предупреждения нет", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(
      invoice([row(), row({ row: 2, occurredLocal: "2026-09-08T16:02", liters: 56.34 })]),
      new Set([known]), [card], new Set(["Großbeeren"]), { hasStatementInPeriod: true }, null,
    );
    expect(plan.overlapWarning).toBe(false);
  });

  it("ручной итог за тот же период с другими суммами — расхождение ДО записи", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap,
      { net_total: 100, gross_total: 119 },
    );
    expect(plan.invoiceConflict).toEqual({ net: 100, gross: 119 });
  });

  it("ручной итог совпадает — конфликта нет", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap,
      { net_total: 298.1, gross_total: 354.74 },
    );
    expect(plan.invoiceConflict).toBeNull();
  });
});

describe("два счёта за один период (176)", () => {
  const loaded = (no: string, source: string) => ({
    net_total: 1000, gross_total: 1190, source, invoice_no: no,
  });
  const second = { ...invoice([row()]), invoiceNo: "D900002" };

  it("другой номер при уже загруженном счёте — сложение, а не конфликт", () => {
    // Решение владельца 23.09: бывает по два счёта за половину месяца, и второй
    // добавляется к первому. Прежде «другая сумма» грозила перезаписью.
    const plan = planInvoice(second, new Set(), [card], new Set(["Großbeeren"]),
      { hasStatementInPeriod: true }, loaded("D900001", "invoice_pdf"));
    expect(plan.invoiceConflict).toBeNull();
    expect(plan.addsToInvoice).toBe(true);
    expect(plan.existingInvoiceNo).toBe("D900001");
  });

  it("тот же номер — не сложение: это повторная загрузка того же документа", () => {
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(["Großbeeren"]),
      { hasStatementInPeriod: true }, loaded("D900001", "invoice_pdf"));
    expect(plan.addsToInvoice).toBe(false);
  });

  it("ручной итог перезаписывается счётом — предупреждение остаётся", () => {
    const plan = planInvoice(second, new Set(), [card], new Set(["Großbeeren"]),
      { hasStatementInPeriod: true }, loaded("", "manual"));
    expect(plan.addsToInvoice).toBe(false);
    expect(plan.invoiceConflict).not.toBeNull();
  });
});

import { existingInvoiceForPlan } from "./invoice-plan";

describe("второй счёт за ту же половину (ночной аудит 27.09, M2)", () => {
  it("прежний итог из PDF с другим номером — новое слагаемое, а не «перезапишет сумму»", () => {
    // Ровно то, что действие читает из fuel_invoices: без source и номера план видел
    // «конфликт» у любого второго законного счёта.
    const existing = existingInvoiceForPlan({ net_total: "500.00", gross_total: "595.00", source: "invoice_pdf", invoice_no: "D800000" });
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap, existing);
    expect(plan.addsToInvoice).toBe(true);
    expect(plan.invoiceConflict).toBeNull();
  });

  it("ручной итог с другой суммой — по-прежнему предупреждение о перезаписи", () => {
    const existing = existingInvoiceForPlan({ net_total: 500, gross_total: null, source: "manual", invoice_no: "" });
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap, existing);
    expect(plan.invoiceConflict).not.toBeNull();
  });

  it("строки нет — нет и прежнего итога", () => {
    expect(existingInvoiceForPlan(null)).toBeNull();
  });
});
