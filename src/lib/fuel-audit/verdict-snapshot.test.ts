import { describe, expect, it } from "vitest";
import { snapshotDelta, verdictStillHolds } from "./verdict-snapshot";

describe("verdictStillHolds", () => {
  it("гаснет, когда содержание выросло", () => {
    expect(verdictStillHolds("A9", { count: 1 }, { count: 6 })).toBe(false);
    expect(verdictStillHolds("N", { liters: 180 }, { liters: 360 })).toBe(false);
    expect(verdictStillHolds("N", { consumption: 12.1 }, { consumption: 14.8 })).toBe(false);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2105 })).toBe(false);
  });
  it("держится при уменьшении, в допуске, без изменений и без снимка", () => {
    expect(verdictStillHolds("A9", { count: 6 }, { count: 4 })).toBe(true);
    expect(verdictStillHolds("N", { liters: 180 }, { liters: 180.3 })).toBe(true);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2100 })).toBe(true);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2100.9 })).toBe(true);
    expect(verdictStillHolds("A1", null, { liters: 40 })).toBe(true);
  });
  it("поля, которого нет в обоих снимках, не касается", () => {
    expect(verdictStillHolds("A1", { liters: 40 }, { count: 9 })).toBe(true);
    expect(verdictStillHolds("A1", {}, { liters: 40 })).toBe(true);
  });
});

describe("snapshotDelta", () => {
  it("отдаёт первое выросшее поле", () => {
    expect(snapshotDelta({ count: 1 }, { count: 6 })).toEqual({ field: "count", was: 1, now: 6 });
    expect(snapshotDelta({ count: 1, liters: 10 }, { count: 3, liters: 99 })?.field).toBe("count");
    expect(snapshotDelta({ count: 1, liters: 10 }, { count: 1, liters: 99 })?.field).toBe("liters");
  });
  it("null, когда ничего не выросло", () => {
    expect(snapshotDelta(null, { count: 6 })).toBeNull();
    expect(snapshotDelta({ count: 6 }, { count: 6 })).toBeNull();
  });
});
