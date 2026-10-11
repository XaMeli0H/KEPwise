import { describe, expect, it } from "vitest";
import { repairStatsByYear, repairsOfYear } from "./repair-stats";

const part = (quantity: number, unit_price: number, removed = false) => ({
  quantity,
  unit_price,
  removed_at: removed ? "2026-01-01T00:00:00Z" : null,
});

const repairs = [
  { id: "r5", occurred_on: "2027-01-01", labor_cost: 10 },
  { id: "r4", occurred_on: "2026-12-31", labor_cost: 100 },
  { id: "r3", occurred_on: "2026-02-01", labor_cost: 30 },
  { id: "r2", occurred_on: "2026-01-31", labor_cost: "20.5" },
  { id: "r1", occurred_on: "2025-12-31", labor_cost: 7 },
];
const parts = new Map([
  ["r4", [part(2, 50), part(1, 999, true)]],
  ["r2", [part(1, 9.5)]],
  ["r1", [part(1, 1000)]],
]);

describe("repairStatsByYear", () => {
  it("границы месяцев: 31 января и 1 февраля — разные столбцы", () => {
    const s = repairStatsByYear(repairs, parts, 2026);
    expect(s.months[0]).toEqual({ count: 1, total: 30 });
    expect(s.months[1]).toEqual({ count: 1, total: 30 });
    expect(s.months).toHaveLength(12);
  });

  it("границы года: 31 декабря остаётся в своём году, 1 января — в следующем", () => {
    const s = repairStatsByYear(repairs, parts, 2026);
    expect(s.count).toBe(3);
    // Работа + живые запчасти; убранная запчасть (999) в сумму не входит.
    expect(s.months[11]).toEqual({ count: 1, total: 200 });
    expect(s.total).toBe(260);
  });

  it("переключатель года: годы — по всем ремонтам машины, новые сверху; суммы — только выбранного", () => {
    expect(repairStatsByYear(repairs, parts, 2026).years).toEqual([2027, 2026, 2025]);
    const prev = repairStatsByYear(repairs, parts, 2025);
    expect(prev).toMatchObject({ year: 2025, count: 1, total: 1007, years: [2027, 2026, 2025] });
    expect(prev.months[11]).toEqual({ count: 1, total: 1007 });
    expect(prev.months.slice(0, 11).every((m) => m.count === 0 && m.total === 0)).toBe(true);
  });

  it("год без ремонтов и машина без ремонтов — нули, а не падение", () => {
    expect(repairStatsByYear(repairs, parts, 2024)).toMatchObject({ count: 0, total: 0, years: [2027, 2026, 2025] });
    const empty = repairStatsByYear([], new Map(), 2026);
    expect(empty).toMatchObject({ count: 0, total: 0, years: [] });
    expect(empty.months).toHaveLength(12);
  });

  it("ремонт без запчастей считается по работе", () => {
    expect(repairStatsByYear(repairs, new Map(), 2027)).toMatchObject({ count: 1, total: 10 });
  });
});

describe("repairsOfYear", () => {
  it("отбирает по дате работы", () => {
    expect(repairsOfYear(repairs, 2026).map((r) => r.id)).toEqual(["r4", "r3", "r2"]);
  });
});
