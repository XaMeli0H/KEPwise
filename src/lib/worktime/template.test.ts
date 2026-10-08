import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import { templateDays, type TemplateInput } from "./template";

const feb = monthCalendar("2026-02", "mon_fri", "BE");

const base = (p: Partial<TemplateInput> = {}): TemplateInput => ({
  calendar: feb,
  range: { start: null, end: null },
  existing: new Set(),
  blocked: new Set(),
  minutes: 510,
  ...p,
});

describe("templateDays", () => {
  it("fills every workday of February 2026 with the given minutes", () => {
    const { days } = templateDays(base());
    expect(days).toHaveLength(20);
    expect(days[0]).toEqual({ date: "2026-02-02", minutes: 510, code: null, absentMinutes: null });
  });

  it("skips days that already have an entry and virtual (blocked) days", () => {
    const { days } = templateDays(base({ existing: new Set(["2026-02-03"]), blocked: new Set(["2026-02-04"]) }));
    expect(days).toHaveLength(18);
    expect(days.find((d) => d.date === "2026-02-03")).toBeUndefined();
    expect(days.find((d) => d.date === "2026-02-04")).toBeUndefined();
  });

  it("works for October: blocked 05.10 and existing 06.10 are skipped", () => {
    const oct = monthCalendar("2026-10", "mon_fri", "BE");
    const { days } = templateDays(base({ calendar: oct, blocked: new Set(["2026-10-05"]), existing: new Set(["2026-10-06"]) }));
    expect(days.find((d) => d.date === "2026-10-05")).toBeUndefined();
    expect(days.find((d) => d.date === "2026-10-06")).toBeUndefined();
    expect(days.find((d) => d.date === "2026-10-07")?.minutes).toBe(510);
  });

  it("respects the employment range (inclusive, null = open)", () => {
    const end = templateDays(base({ range: { start: null, end: "2026-02-13" } })).days;
    expect(end).toHaveLength(10);
    expect(end[end.length - 1].date).toBe("2026-02-13");
    const both = templateDays(base({ range: { start: "2026-02-10", end: "2026-02-12" } })).days;
    expect(both.map((d) => d.date)).toEqual(["2026-02-10", "2026-02-11", "2026-02-12"]);
  });

  it("holidays come in blocked (virtual F) and stay empty; Dec 24 is an ordinary workday", () => {
    const dec = monthCalendar("2026-12", "mon_fri", "BE");
    const { days } = templateDays(base({ calendar: dec, blocked: new Set(["2026-12-25"]) }));
    expect(days.find((d) => d.date === "2026-12-25")).toBeUndefined();
    expect(days.some((d) => d.code !== null)).toBe(false);
    const eve = days.find((d) => d.date === "2026-12-24")!;
    expect(eve.code).toBeNull();
    expect(eve.minutes).toBe(510);
  });

  it("returns days sorted by date", () => {
    const { days } = templateDays(base({ calendar: [...feb].reverse() }));
    const dates = days.map((d) => d.date);
    expect(dates).toEqual([...dates].sort());
  });
});
