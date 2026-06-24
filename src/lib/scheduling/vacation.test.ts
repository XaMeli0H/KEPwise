import { describe, it, expect } from "vitest";
import { vacationDaysUsed, remainingVacation } from "./vacation";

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
});
