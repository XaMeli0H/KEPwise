import { describe, expect, it } from "vitest";
import {
  AI_MONTHLY_LIMIT_DEFAULT,
  usagePercent,
  usageStatus,
} from "./usage";

describe("usageStatus (spec M8: default 1500 limit, 80% warn)", () => {
  it("is ok below the warn threshold", () => {
    expect(usageStatus(0)).toBe("ok");
    expect(usageStatus(1199)).toBe("ok");
  });
  it("warns from 80% (1200) up to the limit", () => {
    expect(usageStatus(1200)).toBe("warning");
    expect(usageStatus(AI_MONTHLY_LIMIT_DEFAULT - 1)).toBe("warning");
  });
  it("blocks at and above the limit (1500)", () => {
    expect(usageStatus(AI_MONTHLY_LIMIT_DEFAULT)).toBe("blocked");
    expect(usageStatus(99999)).toBe("blocked");
  });
});

describe("usageStatus with per-org limits", () => {
  it("respects a custom limit", () => {
    expect(usageStatus(7, 10)).toBe("ok");
    expect(usageStatus(8, 10)).toBe("warning"); // ceil(10*0.8)=8
    expect(usageStatus(10, 10)).toBe("blocked");
  });
  it("warn threshold rounds up for small limits", () => {
    // ceil(3*0.8)=3 → warning совпадает с blocked-границей, ниже — ok
    expect(usageStatus(2, 3)).toBe("ok");
    expect(usageStatus(3, 3)).toBe("blocked");
  });
  it("limit 0 or negative blocks AI entirely", () => {
    expect(usageStatus(0, 0)).toBe("blocked");
    expect(usageStatus(0, -5)).toBe("blocked");
  });
});

describe("usagePercent", () => {
  it("is 0 at zero and caps at 100", () => {
    expect(usagePercent(0)).toBe(0);
    expect(usagePercent(750)).toBe(50);
    expect(usagePercent(99999)).toBe(100);
  });
  it("is exactly 100 at the limit", () => {
    expect(usagePercent(AI_MONTHLY_LIMIT_DEFAULT)).toBe(100);
  });
  it("works with custom limits and treats limit<=0 as 100%", () => {
    expect(usagePercent(5, 10)).toBe(50);
    expect(usagePercent(0, 0)).toBe(100);
  });
});
