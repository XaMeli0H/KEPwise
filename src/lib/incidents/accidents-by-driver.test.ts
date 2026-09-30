import { describe, expect, it } from "vitest";
import { accidentCostLine, accidentStatsByDriver, type AccidentForStats } from "./accidents-by-driver";

const a = (over: Partial<AccidentForStats>): AccidentForStats => ({
  driver_id: "d1",
  driver_source: "manual",
  occurred_at: "2026-09-10T08:40:00Z",
  fault: "ours",
  company_amount: null,
  voided_at: null,
  ...over,
});

describe("accidentStatsByDriver", () => {
  it("counts per driver, by fault, and only known costs", () => {
    const s = accidentStatsByDriver(
      [
        a({}),
        a({ fault: "third_party", company_amount: 500 }),
        a({ driver_id: "d2", company_amount: 0 }),
        a({ driver_id: null, fault: "unknown" }),
      ],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(s.map((r) => r.driverId)).toEqual(["d1", "d2", null]);
    expect(s[0]).toMatchObject({ count: 2, byFault: { ours: 1, third_party: 1, unknown: 0 }, companyCost: 500, costKnown: 1 });
    expect(s[1]).toMatchObject({ count: 1, companyCost: 0, costKnown: 1 });
  });

  it("skips voided and out-of-period accidents, day in the company timezone", () => {
    const s = accidentStatsByDriver(
      [
        a({ voided_at: "2026-09-11T00:00:00Z" }),
        // 23:50 Berlin on 31.12 is still inside the period, though UTC is 22:50.
        a({ occurred_at: "2026-12-31T22:50:00Z", driver_id: "late" }),
        a({ occurred_at: "2027-01-01T00:30:00Z", driver_id: "next-year" }),
      ],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(s.map((r) => r.driverId)).toEqual(["late"]);
  });

  it("marks rows attributed to the current driver", () => {
    const [r] = accidentStatsByDriver([a({ driver_source: "current" })], "2026-01-01", "2026-12-31", "Europe/Berlin");
    expect(r.currentSourceCount).toBe(1);
  });
});

describe("accidentCostLine (F9c)", () => {
  it("ничего не внесено — строки нет, а не «0 €»", () => {
    expect(accidentCostLine({ count: 3, companyCost: 0, costKnown: 0 })).toBeNull();
  });
  it("внесённый ноль — это ноль, а не пусто", () => {
    expect(accidentCostLine({ count: 1, companyCost: 0, costKnown: 1 })).toEqual({ amount: 0, known: 1, of: 1, partial: false });
  });
  it("внесено не во всех делах — сумма помечена частичной", () => {
    expect(accidentCostLine({ count: 3, companyCost: 500, costKnown: 1 })).toEqual({ amount: 500, known: 1, of: 3, partial: true });
  });
});
