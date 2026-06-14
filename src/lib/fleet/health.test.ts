import { describe, expect, it } from "vitest";
import { calcHealthStatus, calcKmUntilService } from "./health";

describe("calcKmUntilService", () => {
  it("returns remaining km before the next service is due", () => {
    // last service at 100_000, interval 15_000 → due at 115_000; now at 110_000
    expect(calcKmUntilService(110_000, 100_000, 15_000)).toBe(5_000);
  });

  it("goes negative when service is overdue", () => {
    expect(calcKmUntilService(120_000, 100_000, 15_000)).toBe(-5_000);
  });
});

describe("calcHealthStatus", () => {
  it("is green with plenty of km left", () => {
    expect(calcHealthStatus(100_000, 100_000, 15_000)).toBe("green");
  });

  it("turns yellow at the 2000 km reminder threshold (spec M9)", () => {
    // 2000 km remaining exactly → yellow
    expect(calcHealthStatus(113_000, 100_000, 15_000)).toBe("yellow");
  });

  it("turns red within 500 km of service", () => {
    expect(calcHealthStatus(114_600, 100_000, 15_000)).toBe("red");
  });

  it("stays red when overdue", () => {
    expect(calcHealthStatus(116_000, 100_000, 15_000)).toBe("red");
  });
});
