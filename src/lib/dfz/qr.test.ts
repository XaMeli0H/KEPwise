import { describe, expect, it } from "vitest";
import { qrDeadline, qrPhase } from "./qr";

describe("qr", () => {
  it("deadline", () => {
    expect(qrDeadline("2026-11-03")).toBe("2026-11-13");
    expect(qrDeadline("2026-12-28")).toBe("2027-01-07");
  });
  it.each([
    [0, "ok"], [6, "ok"], [7, "expiring"], [9, "expiring"], [10, "expired"], [30, "expired"],
  ] as const)("day %i -> %s", (n, phase) => {
    const today = new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 10);
    expect(qrPhase("2026-11-01", today)).toBe(phase);
  });
});
