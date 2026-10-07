import { describe, expect, it } from "vitest";
import { planImport, type PlanCard } from "./import-plan";
import type { ParsedStatement } from "./providers";

const row = (o: Partial<ParsedStatement["rows"][number]> = {}) => ({
  row: 2, cardNumber: "482682", cardLabel: "KURIER 2", occurredLocal: "2026-08-20T17:16", liters: 63.1, product: "diesel" as const, productRaw: "Diesel",
  pumpAmountGross: 108.9, stationRaw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau", ...o,
});
const parsed = (rows: ParsedStatement["rows"]): ParsedStatement => ({ provider: "hoyer", customerNo: "925131", rows, errors: [] });
const card = (o: Partial<PlanCard> = {}): PlanCard => ({ provider: "Hoyer", card_number: "482682", status: "active", current_holder_id: "e1", ...o });

describe("planImport", () => {
  it("separates new and known rows by tx key", () => {
    const p = planImport(parsed([row(), row({ occurredLocal: "2026-08-21T09:00", liters: 40 })]), new Set(["hoyer:482682:2026-08-20T17:16:63.10"]),
      [card()], new Set());
    expect(p.newRows).toHaveLength(1);
    expect(p.knownKeys).toEqual(["hoyer:482682:2026-08-20T17:16:63.10"]);
    expect(p.periodFrom).toBe("2026-08-20");
    expect(p.periodTo).toBe("2026-08-21");
    expect(p.newStations).toEqual(["Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau"]);
  });
  it("lists unknown cards and cards without holder", () => {
    const p = planImport(parsed([row({ cardNumber: "1", cardLabel: "KURIER 9" }), row({ cardNumber: "2", cardLabel: "KURIER 8" }), row({ cardNumber: "2", occurredLocal: "2026-08-22T10:00" })]),
      new Set(), [card({ card_number: "2", current_holder_id: null })], new Set());
    expect(p.unknownCards).toEqual([{ cardNumber: "1", label: "KURIER 9", count: 1 }]);
    expect(p.cardsWithoutHolder).toEqual([{ cardNumber: "2", label: "KURIER 8", count: 2 }]);
  });
  it("counts rows per product in the fixed order", () => {
    const p = planImport(parsed([
      row({ product: "adblue", occurredLocal: "2026-08-20T17:20" }), row(), row({ product: "other", occurredLocal: "2026-08-20T18:00" }),
      row({ product: "petrol", occurredLocal: "2026-08-20T19:00" }), row({ product: "diesel", occurredLocal: "2026-08-20T20:00" }),
    ]), new Set(), [], new Set());
    expect(p.byProduct).toEqual([
      { product: "diesel", count: 2 }, { product: "petrol", count: 1 }, { product: "adblue", count: 1 }, { product: "other", count: 1 },
    ]);
  });
  // Выписка несёт второе значение карты в колонке Kennzeichen (07.10, `cardByDocLabel`).
  it("карта, заведённая под вторым значением, — не «незнакомая»", () => {
    const p = planImport(parsed([row({ cardNumber: "482856", cardLabel: "2642290" })]), new Set(),
      [card({ card_number: "2642290" })], new Set());
    expect(p.unknownCards).toEqual([]);
    expect(p.cardsWithoutHolder).toEqual([]);
  });
  it("номер нашёл архивную карту — второе значение не проверяется, как в резолвере", () => {
    const p = planImport(parsed([row({ cardNumber: "482856", cardLabel: "2642290" })]), new Set(),
      [card({ card_number: "482856", status: "archived", current_holder_id: null }), card({ card_number: "2642290" })], new Set());
    expect(p.unknownCards).toHaveLength(1);
  });
  it("archived card counts as unknown", () => {
    expect(planImport(parsed([row()]), new Set(), [card({ status: "archived", current_holder_id: null })], new Set()).unknownCards).toHaveLength(1);
  });
  it("matches the card provider case-insensitively", () => {
    const p = planImport(parsed([row()]), new Set(), [card({ provider: "HOYER" })], new Set());
    expect(p.unknownCards).toEqual([]);
    expect(p.cardsWithoutHolder).toEqual([]);
  });
  it("a card with the same number from another provider is unknown", () => {
    const p = planImport(parsed([row()]), new Set(), [card({ provider: "DKV" })], new Set());
    expect(p.unknownCards).toEqual([{ cardNumber: "482682", label: "KURIER 2", count: 1 }]);
  });
  it("prefers the non-archived card when an archived one has the same number", () => {
    const p = planImport(parsed([row()]), new Set(),
      [card({ status: "active", current_holder_id: "e1" }), card({ status: "archived", current_holder_id: null })], new Set());
    expect(p.unknownCards).toEqual([]);
    expect(p.cardsWithoutHolder).toEqual([]);
  });
  it("known stations are not new; each new station is listed once", () => {
    const other = "Aral - Hauptstr. 5, 10115 Berlin";
    const p = planImport(parsed([row(), row({ occurredLocal: "2026-08-22T10:00" }), row({ stationRaw: other, occurredLocal: "2026-08-23T10:00" })]),
      new Set(), [card()], new Set([other]));
    expect(p.newStations).toEqual(["Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau"]);
  });
  it("a repeated row in the same file is an error, neither new nor known", () => {
    const p = planImport(parsed([row({ row: 2 }), row({ row: 3 }), row({ row: 4, occurredLocal: "2026-08-21T09:00" })]),
      new Set(), [card()], new Set());
    expect(p.newRows.map((r) => r.row)).toEqual([2, 4]);
    expect(p.knownKeys).toEqual([]);
    expect(p.rowsTotal).toBe(2);
    expect(p.errors).toEqual([{ row: 3, message: "duplicate_row" }]);
    expect(p.byProduct).toEqual([{ product: "diesel", count: 2 }]);
  });
  it("a repeat of an already loaded row is known once and a duplicate error once", () => {
    const p = planImport(parsed([row({ row: 2 }), row({ row: 3 })]), new Set(["hoyer:482682:2026-08-20T17:16:63.10"]), [card()], new Set());
    expect(p.knownKeys).toHaveLength(1);
    expect(p.newRows).toEqual([]);
    expect(p.errors).toEqual([{ row: 3, message: "duplicate_row" }]);
  });
  it("держатель — на день заправки, как у резолвера, а не сейчас", () => {
    const handovers = [
      { card_id: "c1", action: "issued" as const, employee_id: "e1", occurred_on: "2026-08-15", created_at: "2026-08-15T08:00:00Z" },
      { card_id: "c1", action: "returned" as const, employee_id: "e1", occurred_on: "2026-09-01", created_at: "2026-09-01T08:00:00Z" },
    ];
    const returned = card({ id: "c1", current_holder_id: null, handovers });
    expect(planImport(parsed([row()]), new Set(), [returned], new Set()).cardsWithoutHolder).toEqual([]);
    expect(planImport(parsed([row({ occurredLocal: "2026-08-10T09:00" })]), new Set(), [returned], new Set()).cardsWithoutHolder)
      .toEqual([{ cardNumber: "482682", label: "KURIER 2", count: 1 }]);
  });

  it("empty statement gives empty plan and passes parse errors through", () => {
    const p = planImport({ ...parsed([]), errors: [{ row: 3, message: "bad_date" }] }, new Set(), [], new Set());
    expect(p).toMatchObject({ periodFrom: "", periodTo: "", rowsTotal: 0, newRows: [], byProduct: [], errors: [{ row: 3, message: "bad_date" }] });
  });
});
