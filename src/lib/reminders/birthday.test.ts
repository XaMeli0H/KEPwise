import { describe, it, expect } from "vitest";
import { isBirthdaySoon, turningAge } from "./birthday";

describe("isBirthdaySoon", () => {
  it("is true on the birthday itself", () => {
    expect(isBirthdaySoon("1990-06-23", "2026-06-23", 7)).toBe(true);
  });

  it("is true within the window", () => {
    expect(isBirthdaySoon("1990-06-28", "2026-06-23", 7)).toBe(true);
  });

  it("is false outside the window", () => {
    expect(isBirthdaySoon("1990-07-05", "2026-06-23", 7)).toBe(false);
  });

  it("is false for a birthday that just passed", () => {
    expect(isBirthdaySoon("1990-06-20", "2026-06-23", 7)).toBe(false);
  });

  it("handles year-boundary crossing", () => {
    expect(isBirthdaySoon("1990-01-02", "2026-12-28", 7)).toBe(true);
  });

  it("returns false for null/empty", () => {
    expect(isBirthdaySoon(null, "2026-06-23")).toBe(false);
    expect(isBirthdaySoon(undefined, "2026-06-23")).toBe(false);
  });
});

describe("turningAge", () => {
  it("computes age at next birthday before the birthday", () => {
    expect(turningAge("1990-06-28", "2026-06-23")).toBe(36);
  });

  it("computes next year's age after the birthday passed", () => {
    expect(turningAge("1990-06-20", "2026-06-23")).toBe(37);
  });

  it("on the birthday counts this year's age", () => {
    expect(turningAge("1990-06-23", "2026-06-23")).toBe(36);
  });
});
