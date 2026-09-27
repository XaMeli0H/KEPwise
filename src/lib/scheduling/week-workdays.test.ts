import { describe, expect, it } from "vitest";
import { weekWorkdays } from "./week-workdays";

describe("weekWorkdays (OPS L17)", () => {
  it("пн–пт: пять дней, выходные не считаются", () => {
    expect(weekWorkdays("2026-09-14")).toEqual(["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"]);
  });
  it("mon_sat: суббота рабочая, воскресенье — никогда", () => {
    expect(weekWorkdays("2026-09-14", "mon_sat")).toHaveLength(6);
  });
  it("праздник земли не считается", () => {
    expect(weekWorkdays("2026-09-28", "mon_fri", new Set(["2026-10-03", "2026-09-30"]))).not.toContain("2026-09-30");
  });
});
