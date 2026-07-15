import { describe, expect, it } from "vitest";
import { complaintsBreakdown, fuelTrend } from "./aggregates";

const m = (month: string, liters: number, km: number | null, lPer100: number | null) => ({
  periodMonth: month,
  liters,
  km,
  lPer100,
});

describe("fuelTrend", () => {
  it("считает дельту к прошлому месяцу и серию роста", () => {
    const t = fuelTrend("B-01", [
      m("2026-03", 300, 2000, 15.0),
      m("2026-04", 310, 2000, 15.5),
      m("2026-05", 330, 2000, 16.5),
      m("2026-06", 350, 2000, 17.5),
    ]);
    expect(t.vehicle).toBe("B-01");
    expect(t.months[0].deltaPct).toBeNull(); // сравнивать не с чем
    expect(t.months[1].deltaPct).toBeCloseTo(3.3, 1); // 15.5 vs 15.0
    expect(t.risingStreak).toBe(3); // росло апрель→май→июнь
  });

  it("падение расхода обнуляет серию", () => {
    const t = fuelTrend("B-03", [
      m("2026-04", 310, 2000, 15.5),
      m("2026-05", 330, 2000, 16.5),
      m("2026-06", 300, 2000, 15.0),
    ]);
    expect(t.risingStreak).toBe(0);
  });

  it("null-расход (baseline/дыра) не ломает серию и дельты", () => {
    const t = fuelTrend("B-02", [
      m("2026-05", 300, null, null),
      m("2026-06", 320, 2000, 16.0),
    ]);
    expect(t.months[0].deltaPct).toBeNull();
    expect(t.months[1].deltaPct).toBeNull(); // нет предыдущего значения
    expect(t.risingStreak).toBe(0);
  });
});

describe("complaintsBreakdown", () => {
  it("группирует с долями и помесячной динамикой, сортирует по убыванию", () => {
    const rows = [
      { key: "Tour 7", month: "2026-06" },
      { key: "Tour 7", month: "2026-07" },
      { key: "Tour 7", month: "2026-07" },
      { key: "Tour 2", month: "2026-07" },
      { key: "—", month: "2026-06" },
    ];
    const g = complaintsBreakdown(rows);
    expect(g[0]).toEqual({
      key: "Tour 7",
      count: 3,
      sharePct: 60,
      byMonth: { "2026-06": 1, "2026-07": 2 },
    });
    expect(g.map((x) => x.key)).toEqual(["Tour 7", "Tour 2", "—"]);
  });

  it("пустой вход — пустой выход", () => {
    expect(complaintsBreakdown([])).toEqual([]);
  });
});
