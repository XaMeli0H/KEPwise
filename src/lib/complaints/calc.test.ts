import { describe, expect, it } from "vitest";
import { isResolved, daysSince, isOverdue } from "./calc";

describe("isResolved", () => {
  it("true only when internal status is resolved", () => {
    expect(isResolved("resolved")).toBe(true);
    expect(isResolved("open")).toBe(false);
    expect(isResolved("in_progress")).toBe(false);
  });
});

describe("daysSince", () => {
  it("counts whole days", () => {
    expect(daysSince("2026-06-10T00:00:00Z", "2026-06-14T00:00:00Z")).toBe(4);
  });
  it("zero for same instant", () => {
    expect(daysSince("2026-06-14T08:00:00Z", "2026-06-14T08:00:00Z")).toBe(0);
  });
});

describe("isOverdue", () => {
  const now = "2026-06-18T00:00:00Z";
  it("overdue when open and >3 days stale", () => {
    expect(isOverdue("2026-06-14T00:00:00Z", now, false)).toBe(true); // 4 days
  });
  it("not overdue within 3 days", () => {
    expect(isOverdue("2026-06-16T00:00:00Z", now, false)).toBe(false); // 2 days
  });
  it("never overdue when resolved", () => {
    expect(isOverdue("2026-01-01T00:00:00Z", now, true)).toBe(false);
  });
});
