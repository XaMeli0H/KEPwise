import { describe, expect, it } from "vitest";
import {
  allocateFifo,
  itemLotStats,
  linePrice,
  liveLots,
  lotBalances,
  lotTakenSummary,
  lotUsage,
  netTakesByLot,
  stockValueFromLots,
  takeSegments,
  uncoveredQty,
  unpricedRemaining,
  type LotSource,
  type LotTake,
} from "./lots";

const lot = (id: string, quantity: number, unit_price: number | null, occurred_on: string, created_at = `${occurred_on}T10:00:00Z`): LotSource => ({
  id,
  quantity,
  unit_price,
  occurred_on,
  created_at,
  supplier: "MANN",
  is_adjustment: false,
});
const take = (id: string, lot_id: string, movement_id: string, quantity: number, direction: "take" | "return" = "take"): LotTake => ({
  id,
  lot_id,
  movement_id,
  quantity,
  direction,
});

describe("lotBalances / liveLots", () => {
  it("две партии 10 по 2,50 и 6 по 3,00, списано 12: первая пуста, во второй осталось 4; старые сверху", () => {
    const lots = [lot("B", 6, 3, "2026-10-27"), lot("A", 10, 2.5, "2026-09-27")];
    const takes = [take("t1", "A", "m1", 10), take("t2", "B", "m1", 2)];
    const b = lotBalances(lots, takes);
    expect(b.map((x) => [x.id, x.taken, x.remaining])).toEqual([
      ["A", 10, 0],
      ["B", 2, 4],
    ]);
    expect(liveLots(b).map((x) => x.id)).toEqual(["B"]);
  });

  it("закупка задним числом (occurred_on раньше) встаёт первой, хотя created_at позже", () => {
    const lots = [lot("new", 5, 1, "2026-10-20", "2026-10-28T09:00:00Z"), lot("old", 5, 1, "2026-10-25", "2026-10-25T09:00:00Z")];
    expect(lotBalances(lots, []).map((x) => x.id)).toEqual(["new", "old"]);
  });

  it("возврат (direction return) увеличивает remaining той же партии", () => {
    const b = lotBalances([lot("A", 10, 2.5, "2026-09-27")], [take("t1", "A", "m1", 3), take("t2", "A", "m2", 3, "return")]);
    expect(b[0]).toMatchObject({ taken: 0, remaining: 10 });
  });
});

describe("stockValueFromLots / unpricedRemaining", () => {
  it("10 × 2,50 + 6 × 3,00, остаток 16 → 43,00 (не 48)", () => {
    const b = lotBalances([lot("A", 10, 2.5, "2026-09-27"), lot("B", 6, 3, "2026-10-27")], []);
    expect(stockValueFromLots(b)).toBe(43);
  });

  it("партия без цены в стоимость не входит, unpricedRemaining = её остаток", () => {
    const b = lotBalances([lot("A", 4, null, "2026-09-27"), lot("B", 6, 3, "2026-10-27")], [take("t", "A", "m", 1)]);
    expect(stockValueFromLots(b)).toBe(18);
    expect(unpricedRemaining(b)).toBe(3);
  });

  it("отрицательного remaining в сумме нет", () => {
    const b = lotBalances([lot("A", 2, 5, "2026-09-27")], [take("t", "A", "m", 3)]);
    expect(stockValueFromLots(b)).toBe(0);
  });
});

describe("allocateFifo", () => {
  it("5 из [3 по 2,50; 10 по 3,00] → [3 @2,50; 2 @3,00], uncovered 0", () => {
    const r = allocateFifo(
      [
        { id: "A", remaining: 3, unit_price: 2.5 },
        { id: "B", remaining: 10, unit_price: 3 },
      ],
      5,
    );
    expect(r).toEqual({
      takes: [
        { lotId: "A", quantity: 3, unitPrice: 2.5 },
        { lotId: "B", quantity: 2, unitPrice: 3 },
      ],
      uncovered: 0,
    });
  });

  it("пустые партии пропускаются; 7 из [0; 4 @1] → [4 @1], uncovered 3", () => {
    const r = allocateFifo(
      [
        { id: "A", remaining: 0, unit_price: 9 },
        { id: "B", remaining: 4, unit_price: 1 },
      ],
      7,
    );
    expect(r).toEqual({ takes: [{ lotId: "B", quantity: 4, unitPrice: 1 }], uncovered: 3 });
  });

  it("дробные литры: 0,7 из [0,5; 1] → [0,5; 0,2]", () => {
    const r = allocateFifo(
      [
        { id: "A", remaining: 0.5, unit_price: null },
        { id: "B", remaining: 1, unit_price: 2 },
      ],
      0.7,
    );
    expect(r.takes.map((t) => t.quantity)).toEqual([0.5, 0.2]);
    expect(r.uncovered).toBe(0);
  });
});

describe("netTakesByLot", () => {
  it("take(A 3) + return(A 3) + take(B 3) → только B: 3", () => {
    const net = netTakesByLot(
      [take("1", "A", "out", 3), take("2", "A", "out", 3, "return"), take("3", "B", "out", 3)],
      ["out"],
    );
    expect([...net]).toEqual([["B", 3]]);
  });
});

describe("takeSegments / linePrice", () => {
  const lots = new Map([
    ["A", lot("A", 10, 2.5, "2026-09-27")],
    ["B", lot("B", 10, 3, "2026-10-27")],
  ]);

  it("1 × 2,50 + 2 × 3,00 → lineTotal 8,50, unitPrice 2,83, priceKnown true", () => {
    const segs = takeSegments({ id: "out", quantity: 3 }, [take("1", "A", "out", 1), take("2", "B", "out", 2)], lots);
    expect(segs).toEqual([
      { lotId: "A", quantity: 1, unitPrice: 2.5, occurredOn: "2026-09-27", supplier: "MANN", isAdjustment: false },
      { lotId: "B", quantity: 2, unitPrice: 3, occurredOn: "2026-10-27", supplier: "MANN", isAdjustment: false },
    ]);
    expect(linePrice(segs, 3)).toEqual({ unitPrice: 2.83, lineTotal: 8.5, priceKnown: true });
  });

  it("сегмент без партии → priceKnown false, 0/0", () => {
    const segs = takeSegments({ id: "out", quantity: 3 }, [take("1", "A", "out", 1)], lots);
    expect(segs[1]).toEqual({ lotId: null, quantity: 2, unitPrice: null, occurredOn: null, supplier: null, isAdjustment: false });
    expect(linePrice(segs, 3)).toEqual({ unitPrice: 0, lineTotal: 0, priceKnown: false });
  });

  it("партия без цены → priceKnown false", () => {
    const unpriced = new Map([["U", lot("U", 5, null, "2026-09-01")]]);
    const segs = takeSegments({ id: "out", quantity: 2 }, [take("1", "U", "out", 2)], unpriced);
    expect(linePrice(segs, 2).priceKnown).toBe(false);
  });
});

describe("uncoveredQty", () => {
  it("Σ remaining 0, balance −5 → 5; Σ remaining 4, balance 4 → 0", () => {
    expect(uncoveredQty(lotBalances([lot("A", 1, 1, "2026-09-01")], [take("t", "A", "m", 1)]), -5)).toBe(5);
    expect(uncoveredQty(lotBalances([lot("A", 4, 1, "2026-09-01")], []), 4)).toBe(0);
  });
});

describe("lotUsage", () => {
  it("10 из 10 — untouched, 4 из 10 — partial, 0 — exhausted", () => {
    expect(lotUsage({ quantity: 10, remaining: 10 })).toBe("untouched");
    expect(lotUsage({ quantity: 10, remaining: 4 })).toBe("partial");
    expect(lotUsage({ quantity: 10, remaining: 0 })).toBe("exhausted");
  });
});

describe("lotTakenSummary", () => {
  it("запчасть вернули из ремонта (return на возвратный приход) — списанного нет", () => {
    const takes = [take("1", "L", "out1", 3), take("2", "L", "in2", 3, "return")];
    expect(lotTakenSummary("L", takes, new Map())).toEqual({ quantity: 0, repairs: [] });
  });
  it("3 в ремонт A, 2 в ремонт B, 1 свободно → quantity 6, repairs [A, B]", () => {
    const takes = [take("1", "L", "mA", 3), take("2", "L", "mB", 2), take("3", "L", "mFree", 1), take("4", "L", "mB", 1, "return")];
    const parts = new Map([
      ["mA", { repairId: "rA", vehicleLabel: "KW BL 21", occurredOn: "2026-10-12" }],
      ["mB", { repairId: "rB", vehicleLabel: null, occurredOn: "2026-10-13" }],
    ]);
    expect(lotTakenSummary("L", takes, parts)).toEqual({
      quantity: 5,
      repairs: [
        { repairId: "rA", vehicleLabel: "KW BL 21", occurredOn: "2026-10-12" },
        { repairId: "rB", vehicleLabel: null, occurredOn: "2026-10-13" },
      ],
    });
  });
});

describe("itemLotStats", () => {
  it("стоимость, остаток без цены, ближайшая партия и цена следующей", () => {
    const b = lotBalances(
      [lot("A", 10, 2.5, "2026-09-27"), lot("B", 6, 3, "2026-10-27"), lot("U", 2, null, "2026-10-28")],
      [take("t", "A", "m", 7)],
    );
    expect(itemLotStats(b)).toEqual({ lotsValue: 25.5, unpricedQty: 2, nextLot: { unitPrice: 2.5, remaining: 3 }, nextLotAfter: 3 });
  });
  it("без партий — нули и null", () => {
    expect(itemLotStats([])).toEqual({ lotsValue: 0, unpricedQty: 0, nextLot: null, nextLotAfter: null });
  });
  it("одна партия — nextLotAfter null", () => {
    expect(itemLotStats(lotBalances([lot("A", 1, 4, "2026-09-27")], [])).nextLotAfter).toBeNull();
  });
});

describe("takeSegments — нетто по партии", () => {
  it("после переноса (take A, return A, take B) в составе только B", () => {
    const lots = new Map([
      ["A", lot("A", 60, 6.8, "2026-07-05")],
      ["B", lot("B", 60, 6.9, "2026-07-05", "2026-10-28T10:00:00Z")],
    ]);
    const segs = takeSegments(
      { id: "out", quantity: 7.5 },
      [take("1", "A", "out", 7.5), take("2", "A", "out", 7.5, "return"), take("3", "B", "out", 7.5)],
      lots,
    );
    expect(segs).toEqual([{ lotId: "B", quantity: 7.5, unitPrice: 6.9, occurredOn: "2026-07-05", supplier: "MANN", isAdjustment: false }]);
  });
});
