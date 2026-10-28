// Суммы раздела «Ремонты и расходы» досье: одно правило для плитки сводки и строк раздела.
import { describe, expect, it } from "vitest";
import type { RepairPartRow, RepairRow } from "./data";
import { approxUnitPrice, partLineTotal, repairSums, round2 } from "./repair-sums";

const repair = (id: string, over: Partial<RepairRow> = {}): RepairRow => ({
  id,
  occurred_on: "2026-10-01",
  description: "Bremse",
  status: "done",
  kind: "repair",
  labor_cost: 0,
  odometer: null,
  invoice_number: "",
  is_external: false,
  service_name: "",
  cancel_reason: "",
  ...over,
});

const part = (repair_id: string, over: Partial<RepairPartRow> = {}): RepairPartRow => ({
  repair_id,
  name: "Belag",
  quantity: 1,
  unit: "pcs",
  unit_price: 10,
  price_known: true,
  ...over,
});

describe("repairSums", () => {
  it("отменённый ремонт не входит ни в счёт, ни в работу, ни в запчасти", () => {
    const s = repairSums(
      [repair("a", { labor_cost: 100 }), repair("x", { status: "cancelled", labor_cost: 999 })],
      [part("a", { quantity: 2, unit_price: 25 }), part("x", { unit_price: 500 }), part("x", { price_known: false })],
    );
    expect(s.counted.map((r) => r.id)).toEqual(["a"]);
    expect(s).toMatchObject({ labor: 100, parts: 50, unknownPrice: 0 });
  });

  it("открытые ремонты (новый, в работе) в сумму входят — как в списке и статистике", () => {
    const s = repairSums(
      [repair("n", { status: "new", labor_cost: 1 }), repair("p", { status: "in_progress", labor_cost: 2 }), repair("d", { labor_cost: 4 })],
      [part("p")],
    );
    expect(s.counted).toHaveLength(3);
    expect(s).toMatchObject({ labor: 7, parts: 10 });
  });

  it("запчасть без известной цены в сумму не входит и считается отдельно", () => {
    const s = repairSums([repair("a")], [part("a"), part("a", { unit_price: 0, price_known: false }), part("a", { price_known: false })]);
    expect(s).toMatchObject({ parts: 10, unknownPrice: 2 });
  });

  it("копейки — по строке запчасти: хвост плавающей запятой в сумму не попадает", () => {
    const s = repairSums(
      [repair("a", { labor_cost: 0.1 }), repair("b", { labor_cost: 0.2 })],
      [part("a", { quantity: 3, unit_price: 0.1 }), part("b", { quantity: 1.5, unit_price: 3.33 })],
    );
    expect(s.labor).toBe(0.3);
    expect(partLineTotal({ quantity: 1.5, unit_price: 3.33 })).toBe(5);
    expect(s.parts).toBe(5.3);
  });

  it("пусто — нули", () => {
    expect(repairSums([], [])).toEqual({ counted: [], labor: 0, parts: 0, unknownPrice: 0 });
    // Запчасть ремонта, которого нет в выборке, ничего не прибавляет.
    expect(repairSums([], [part("ghost")])).toMatchObject({ parts: 0, unknownPrice: 0 });
  });
});

describe("round2", () => {
  it("до центов", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(1.006)).toBe(1.01);
  });
});

describe("repairSums — сумма строки по партиям (279)", () => {
  it("строка 3 × 2,83 с line_total 8,50 даёт 8,50 в parts", () => {
    const r = repair("r1");
    const sums = repairSums([r], [part("r1", { quantity: 3, unit_price: 2.83, line_total: 8.5 })]);
    expect(sums.parts).toBe(8.5);
    expect(partLineTotal({ quantity: 3, unit_price: 2.83, line_total: 8.5 })).toBe(8.5);
  });
});

describe("approxUnitPrice — пометка «~» у округлённой цены (279)", () => {
  it("3 × 2,83 при line_total 8,50 — цена приблизительная; 2 × 5,00 = 10,00 — нет", () => {
    expect(approxUnitPrice({ quantity: 3, unit_price: 2.83, line_total: 8.5 })).toBe(true);
    expect(approxUnitPrice({ quantity: 2, unit_price: 5, line_total: 10 })).toBe(false);
    expect(approxUnitPrice({ quantity: 2, unit_price: 5 })).toBe(false);
  });
});
