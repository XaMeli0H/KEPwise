import { describe, expect, it } from "vitest";
import { isUnderThreshold, ausweisValid } from "./calc";

describe("isUnderThreshold", () => {
  it("N1 and M1 are ≤3.5t", () => {
    expect(isUnderThreshold("N1")).toBe(true);
    expect(isUnderThreshold("M1")).toBe(true);
  });
  it("N2/N3 are >3.5t", () => {
    expect(isUnderThreshold("N2")).toBe(false);
    expect(isUnderThreshold("N3")).toBe(false);
  });
  it("other is not under threshold", () => {
    expect(isUnderThreshold("other")).toBe(false);
  });
});

describe("ausweisValid", () => {
  const today = "2026-06-19";
  it("valid with no expiry (GLS)", () => {
    expect(ausweisValid(null, today)).toBe(true);
  });
  it("valid when expiry in the future", () => {
    expect(ausweisValid("2027-01-01", today)).toBe(true);
  });
  it("valid on expiry day", () => {
    expect(ausweisValid("2026-06-19", today)).toBe(true);
  });
  it("invalid when expired", () => {
    expect(ausweisValid("2026-01-01", today)).toBe(false);
  });
});
