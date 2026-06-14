import { describe, expect, it } from "vitest";
import {
  AI_MONTHLY_LIMIT,
  AI_WARN_THRESHOLD,
  usagePercent,
  usageStatus,
} from "./usage";

describe("usageStatus (spec M8: 1500 limit, 80% warn)", () => {
  it("is ok below the warn threshold", () => {
    expect(usageStatus(0)).toBe("ok");
    expect(usageStatus(AI_WARN_THRESHOLD - 1)).toBe("ok");
  });
  it("warns from 80% (1200) up to the limit", () => {
    expect(usageStatus(AI_WARN_THRESHOLD)).toBe("warning");
    expect(usageStatus(AI_MONTHLY_LIMIT - 1)).toBe("warning");
  });
  it("blocks at and above the limit (1500)", () => {
    expect(usageStatus(AI_MONTHLY_LIMIT)).toBe("blocked");
    expect(usageStatus(99999)).toBe("blocked");
  });
});

describe("usagePercent", () => {
  it("is 0 at zero and caps at 100", () => {
    expect(usagePercent(0)).toBe(0);
    expect(usagePercent(750)).toBe(50);
    expect(usagePercent(99999)).toBe(100);
  });
  it("is exactly 100 at the limit", () => {
    expect(usagePercent(AI_MONTHLY_LIMIT)).toBe(100);
  });
});
