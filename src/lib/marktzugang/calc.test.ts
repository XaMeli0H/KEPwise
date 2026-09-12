import { describe, expect, it } from "vitest";
import { isUnderThreshold } from "./calc";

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

