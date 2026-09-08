import { describe, it, expect } from "vitest";
import {
  vacationDaysUsed,
  remainingVacation,
  proratedEntitlement,
  adjustmentForBalance,
} from "./vacation";

const v = (starts_on: string, ends_on: string, status: "planned" | "approved" = "approved") => ({
  leave_type: "vacation" as const,
  status,
  starts_on,
  ends_on,
});

describe("vacationDaysUsed", () => {
  it("counts inclusive calendar days within the year", () => {
    expect(vacationDaysUsed([v("2026-03-02", "2026-03-06")], 2026)).toBe(5);
  });

  it("ignores non-vacation leaves", () => {
    const leaves = [
      { leave_type: "unpaid" as const, starts_on: "2026-03-01", ends_on: "2026-03-10" },
      v("2026-04-01", "2026-04-01"),
    ];
    expect(vacationDaysUsed(leaves, 2026)).toBe(1);
  });

  it("clamps cross-year leaves to the year window", () => {
    // Dec 30 2025 → Jan 3 2026: only Jan 1-3 (3 days) count for 2026.
    expect(vacationDaysUsed([v("2025-12-30", "2026-01-03")], 2026)).toBe(3);
    // and the 2025 share is Dec 30, 31 = 2 days.
    expect(vacationDaysUsed([v("2025-12-30", "2026-01-03")], 2025)).toBe(2);
  });

  it("excludes leaves entirely outside the year", () => {
    expect(vacationDaysUsed([v("2027-01-05", "2027-01-10")], 2026)).toBe(0);
  });

  it("can filter by status when requested", () => {
    const leaves = [v("2026-02-01", "2026-02-02", "planned"), v("2026-03-01", "2026-03-01", "approved")];
    expect(vacationDaysUsed(leaves, 2026, { countStatuses: ["approved"] })).toBe(1);
    expect(vacationDaysUsed(leaves, 2026)).toBe(3); // default counts all
  });
});

describe("remainingVacation", () => {
  it("returns entitlement minus used", () => {
    expect(remainingVacation(30, [v("2026-03-02", "2026-03-06")], 2026)).toBe(25);
  });

  it("returns null when no entitlement is set", () => {
    expect(remainingVacation(null, [v("2026-03-02", "2026-03-06")], 2026)).toBeNull();
  });

  it("can go negative when overused", () => {
    expect(remainingVacation(3, [v("2026-03-02", "2026-03-06")], 2026)).toBe(-2);
  });

  it("pro-rates entitlement in the hire year and applies adjustment", () => {
    // Hired July 2026 → 6/12 of 24 = 12 days for 2026; minus 5 used = 7.
    expect(
      remainingVacation(24, [v("2026-03-02", "2026-03-06")], 2026, { employedSince: "2026-07-01" }),
    ).toBe(7);
    // +3 carryover adjustment.
    expect(
      remainingVacation(24, [], 2026, { employedSince: "2026-07-01", adjustment: 3 }),
    ).toBe(15);
  });
});

describe("proratedEntitlement", () => {
  it("full entitlement when no hire date or hired earlier", () => {
    expect(proratedEntitlement(30, null, 2026)).toBe(30);
    expect(proratedEntitlement(30, "2020-05-01", 2026)).toBe(30);
  });
  it("zero before the hire year", () => {
    expect(proratedEntitlement(30, "2027-01-01", 2026)).toBe(0);
  });
  it("pro-rates by months in the hire year", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2026)).toBe(12); // Jul..Dec = 6 mo
    expect(proratedEntitlement(24, "2026-01-15", 2026)).toBe(24); // whole year
    expect(proratedEntitlement(24, "2026-12-20", 2026)).toBe(2); // Dec only = 1/12
  });
  it("null entitlement stays null", () => {
    expect(proratedEntitlement(null, "2026-07-01", 2026)).toBeNull();
  });
});

describe("proratedEntitlement with prorated=false", () => {
  it("gives the full annual entitlement from the first day", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2026, { prorated: false })).toBe(24);
  });

  it("still gives nothing for years before the hire year", () => {
    expect(proratedEntitlement(24, "2026-07-01", 2025, { prorated: false })).toBe(0);
  });
});

describe("adjustmentForBalance", () => {
  it("returns the delta that makes the shown balance equal the entered one", () => {
    // Лимит 24, принят в июле → 12 дней; отгуляно 5 → система считает 7.
    // Человек говорит «на самом деле 10» → поправка +3.
    const delta = adjustmentForBalance(10, 24, [v("2026-03-02", "2026-03-06")], 2026, {
      employedSince: "2026-07-01",
    });
    expect(delta).toBe(3);
  });

  it("round-trips: applying the delta reproduces the entered balance", () => {
    const leaves = [v("2026-03-02", "2026-03-06")];
    const delta = adjustmentForBalance(10, 24, leaves, 2026, { employedSince: "2026-07-01" });
    expect(remainingVacation(24, leaves, 2026, { employedSince: "2026-07-01", adjustment: delta })).toBe(10);
  });

  it("returns 0 when there is no entitlement to correct", () => {
    expect(adjustmentForBalance(10, null, [], 2026)).toBe(0);
  });

  it("can be negative when the real balance is lower", () => {
    expect(adjustmentForBalance(20, 30, [], 2026)).toBe(-10);
  });
});
