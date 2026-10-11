import { describe, expect, it } from "vitest";
import { stockBalance } from "./logic";
import {
  averagePrice,
  isPurchase,
  itemFlow,
  priceDeltas,
  purchaseTotals,
  reversals,
  supplierKey,
  supplierSuggestions,
  supplierSummary,
  type FlowMove,
} from "./purchases";

let n = 0;
const mv = (over: Partial<FlowMove>): FlowMove => {
  n += 1;
  return {
    id: `m${n}`,
    item_id: "i1",
    kind: "in",
    quantity: 1,
    unit_price: 10,
    occurred_on: "2026-10-01",
    created_at: `2026-10-01T10:00:${String(n).padStart(2, "0")}Z`,
    repair_part_id: null,
    supplier: "",
    is_adjustment: false,
    reverses_id: null,
    ...over,
  };
};

describe("что считать закупкой", () => {
  it("приход без ремонта — закупка; возврат из ремонта, корректировка и расход — нет", () => {
    expect(isPurchase(mv({}))).toBe(true);
    expect(isPurchase(mv({ repair_part_id: "p1" }))).toBe(false);
    expect(isPurchase(mv({ is_adjustment: true }))).toBe(false);
    expect(isPurchase(mv({ kind: "out" }))).toBe(false);
  });

  it("reversals: отменённый приход находится по ссылке сторно", () => {
    const bad = mv({ id: "bad" });
    const storno = mv({ id: "s", kind: "out", reverses_id: "bad" });
    expect([...reversals([bad, storno]).keys()]).toEqual(["bad"]);
  });
});

describe("priceDeltas", () => {
  it("сравнивает с предыдущей по ДАТЕ закупкой той же позиции, а не по порядку ввода", () => {
    const sep = mv({ id: "sep", unit_price: 8, occurred_on: "2026-09-01" });
    const oct = mv({ id: "oct", unit_price: 8.4, occurred_on: "2026-10-01" });
    // Внесена позже всех, но задним числом — стоит между ними.
    const mid = mv({ id: "mid", unit_price: 9, occurred_on: "2026-09-15" });
    const d = priceDeltas([sep, oct, mid]);
    expect(d.get("mid")).toEqual({ abs: 1, pct: 12.5 });
    expect(d.get("oct")).toEqual({ abs: -0.6, pct: -6.7 });
    expect(d.has("sep")).toBe(false);
  });

  it("два прихода в один день идут по времени записи; другая позиция не мешает", () => {
    const a = mv({ id: "a", unit_price: 5, created_at: "2026-10-01T08:00:00Z" });
    const b = mv({ id: "b", unit_price: 6, created_at: "2026-10-01T09:00:00Z" });
    const other = mv({ id: "o", item_id: "i2", unit_price: 100 });
    const d = priceDeltas([b, other, a]);
    expect(d.get("b")).toEqual({ abs: 1, pct: 20 });
    expect(d.has("o")).toBe(false);
  });

  it("та же цена — отметки нет; после цены 0 процент не считается; без цены строка пропускается", () => {
    const d = priceDeltas([
      mv({ id: "z", unit_price: 0, occurred_on: "2026-08-01" }),
      mv({ id: "x", unit_price: null, occurred_on: "2026-08-15" }),
      mv({ id: "p", unit_price: 4, occurred_on: "2026-09-01" }),
      mv({ id: "q", unit_price: 4, occurred_on: "2026-10-01" }),
    ]);
    expect(d.get("p")).toEqual({ abs: 4, pct: null });
    expect(d.has("q")).toBe(false);
    expect(d.has("x")).toBe(false);
  });
});

describe("поставщики", () => {
  it("supplierKey: регистр, пробелы и точки не различают поставщика", () => {
    expect(supplierKey("A.T.U.")).toBe(supplierKey("atu "));
    expect(supplierKey("Würth")).toBe("würth");
    expect(supplierKey("  ")).toBe("");
  });

  it("сводка: одна строка на поставщика, самое частое написание, «не указан» последним", () => {
    const rows = supplierSummary([
      mv({ supplier: "ATU", quantity: 2, unit_price: 10 }),
      mv({ supplier: "A.T.U.", quantity: 1, unit_price: 5 }),
      mv({ supplier: "ATU", quantity: 1, unit_price: null }),
      mv({ supplier: "", quantity: 10, unit_price: 100 }),
      mv({ supplier: "Würth", quantity: 1, unit_price: 7 }),
    ]);
    expect(rows.map((r) => r.name)).toEqual(["ATU", "Würth", ""]);
    expect(rows[0]).toMatchObject({ count: 3, total: 25, unpriced: 1 });
    expect(rows[2]).toMatchObject({ key: "", total: 1000 });
  });

  it("подсказки: без пустого, частые сверху", () => {
    expect(
      supplierSuggestions([mv({ supplier: "Würth" }), mv({ supplier: "ATU" }), mv({ supplier: "atu" }), mv({ supplier: "" })]),
    ).toEqual(["ATU", "Würth"]);
  });
});

describe("итоги", () => {
  it("purchaseTotals: закупка без цены в сумму не входит и считается отдельно", () => {
    expect(purchaseTotals([mv({ quantity: 20, unit_price: 8.4 }), mv({ unit_price: null })])).toEqual({
      count: 2,
      total: 168,
      unpriced: 1,
    });
  });

  it("averagePrice: взвешена по количеству; без цен — null", () => {
    expect(averagePrice([mv({ quantity: 10, unit_price: 8 }), mv({ quantity: 30, unit_price: 10 })])).toBe(9.5);
    expect(averagePrice([mv({ unit_price: null })])).toBeNull();
  });

  it("itemFlow: тождество с остатком — возвраты нетто, сторно гасит свой приход", () => {
    const moves = [
      mv({ id: "buy", quantity: 10 }),
      mv({ id: "start", quantity: 4, is_adjustment: true }),
      mv({ id: "typo", quantity: 100 }),
      mv({ id: "storno", kind: "out", quantity: 100, reverses_id: "typo" }),
      mv({ id: "rep", kind: "out", quantity: 5, repair_part_id: "p1" }),
      mv({ id: "back", kind: "in", quantity: 2, repair_part_id: "p1" }),
      mv({ id: "lost", kind: "out", quantity: 1.5 }),
    ];
    const flow = itemFlow(moves);
    expect(flow).toEqual({ purchased: 10, adjusted: 4, toRepairs: 3, writtenOff: 1.5, balance: 9.5 });
    expect(flow.balance).toBe(stockBalance(moves));
  });
});
