import { describe, it, expect } from "vitest";
import { periodRange, isPeriod, DEFAULT_PERIOD } from "./period";

describe("periodRange", () => {
  it("month → first to last day of the current month", () => {
    expect(periodRange("month", "2026-06-19")).toEqual({
      from: "2026-06-01",
      to: "2026-06-30",
    });
  });

  it("month handles 31-day and February", () => {
    expect(periodRange("month", "2026-01-10")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(periodRange("month", "2024-02-05")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("quarter → enclosing 3-month window", () => {
    expect(periodRange("quarter", "2026-06-19")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(periodRange("quarter", "2026-01-15")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(periodRange("quarter", "2026-11-30")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  });

  it("year → whole calendar year", () => {
    expect(periodRange("year", "2026-06-19")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("all → null (unbounded)", () => {
    expect(periodRange("all", "2026-06-19")).toBeNull();
  });
});

describe("isPeriod", () => {
  it("accepts valid keys, rejects others", () => {
    expect(isPeriod("month")).toBe(true);
    expect(isPeriod(DEFAULT_PERIOD)).toBe(true);
    expect(isPeriod("week")).toBe(false);
    expect(isPeriod(undefined)).toBe(false);
  });
});
