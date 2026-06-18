import { describe, expect, it } from "vitest";
import { repairTotal, isUnderWarranty } from "./calc";

describe("repairTotal", () => {
  it("labour plus parts", () => {
    expect(repairTotal(100, [{ cost: 50 }, { cost: 25 }])).toBe(175);
  });
  it("labour only when no parts", () => {
    expect(repairTotal(80, [])).toBe(80);
  });
  it("handles zero labour", () => {
    expect(repairTotal(0, [{ cost: 40 }])).toBe(40);
  });
});

describe("isUnderWarranty", () => {
  it("true when expiry is in the future", () => {
    expect(isUnderWarranty("2027-01-01", "2026-06-18")).toBe(true);
  });
  it("true on the expiry day", () => {
    expect(isUnderWarranty("2026-06-18", "2026-06-18")).toBe(true);
  });
  it("false when expired", () => {
    expect(isUnderWarranty("2025-01-01", "2026-06-18")).toBe(false);
  });
  it("false when no warranty date", () => {
    expect(isUnderWarranty(null, "2026-06-18")).toBe(false);
  });
});
