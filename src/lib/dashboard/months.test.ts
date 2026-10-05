import { describe, it, expect } from "vitest";
import { clipDays, niceTicks, trendMonths } from "./months";

describe("trendMonths", () => {
  it("13 месяцев, последний — текущий по сегодня", () => {
    const m = trendMonths("2026-10-05");
    expect(m).toHaveLength(13);
    expect(m[0]).toMatchObject({ month: "2025-10", start: "2025-10-01", end: "2025-10-31", current: false });
    expect(m[12]).toMatchObject({ month: "2026-10", start: "2026-10-01", end: "2026-10-05", current: true });
  });
  it("1-е число — текущий месяц из одного дня", () => {
    expect(trendMonths("2026-11-01")[12]).toMatchObject({ start: "2026-11-01", end: "2026-11-01" });
  });
  it("февраль високосного года", () => {
    expect(trendMonths("2028-03-10").find((x) => x.month === "2028-02")!.end).toBe("2028-02-29");
  });
});

describe("niceTicks", () => {
  it("круглый шаг, не больше 4 делений", () => {
    expect(niceTicks(56)).toEqual([0, 20, 40, 60]);
    expect(niceTicks(118)).toEqual([0, 50, 100, 150]);
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
  it("не число, бесконечность и минус — [0, 1], без зависания", () => {
    expect(niceTicks(Infinity)).toEqual([0, 1]);
    expect(niceTicks(NaN)).toEqual([0, 1]);
    expect(niceTicks(-5)).toEqual([0, 1]);
  });
});

describe("clipDays", () => {
  it("режет период месяцем, открытый — по end", () => {
    const oct = { start: "2026-10-01", end: "2026-10-05" };
    expect(clipDays("2026-09-28", "2026-10-02", oct)).toEqual(["2026-10-01", "2026-10-02"]);
    expect(clipDays("2026-10-03", null, oct)).toEqual(["2026-10-03", "2026-10-05"]);
    expect(clipDays("2026-08-01", "2026-08-10", oct)).toBeNull();
  });
});
