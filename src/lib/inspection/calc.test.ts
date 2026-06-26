import { describe, it, expect } from "vitest";
import { nextInspectionDue, isInspectionDue } from "./calc";

describe("nextInspectionDue", () => {
  it("adds the interval (2 months) to the last inspection", () => {
    expect(nextInspectionDue("2026-01-15")).toBe("2026-03-15");
    expect(nextInspectionDue("2026-11-30")).toBe("2027-01-30");
  });
  it("returns null when never inspected", () => {
    expect(nextInspectionDue(null)).toBeNull();
  });
});

describe("isInspectionDue", () => {
  it("is due when never inspected", () => {
    expect(isInspectionDue(null, "2026-06-26")).toBe(true);
  });
  it("is due when the interval has passed", () => {
    expect(isInspectionDue("2026-04-01", "2026-06-26")).toBe(true); // due 2026-06-01
  });
  it("is not due within the interval", () => {
    expect(isInspectionDue("2026-06-01", "2026-06-26")).toBe(false); // due 2026-08-01
  });
});
