import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import { templateDays, type TemplateInput } from "./template";

const feb = monthCalendar("2026-02", "mon_fri", "BE");

const base = (p: Partial<TemplateInput> = {}): TemplateInput => ({
  calendar: feb,
  range: { start: null, end: null },
  existing: new Set(),
  absences: new Map(),
  startsAt: "06:00",
  endsAt: "15:00",
  pauseMinutes: 60,
  federalStateMissing: false,
  ...p,
});

describe("templateDays", () => {
  it("fills every workday of February 2026 with the given times", () => {
    const { days, notes } = templateDays(base());
    expect(days).toHaveLength(20);
    expect(days[0]).toEqual({
      date: "2026-02-02",
      startsAt: "06:00",
      endsAt: "15:00",
      pauseMinutes: 60,
      code: null,
      absentMinutes: null,
      writtenMinutes: null,
      recordedOn: null,
    });
    expect(notes).toEqual([]);
  });

  it("skips days that already have an entry", () => {
    const { days } = templateDays(base({ existing: new Set(["2026-02-03"]) }));
    expect(days).toHaveLength(19);
    expect(days.find((d) => d.date === "2026-02-03")).toBeUndefined();
  });

  it("respects the employment range (inclusive, null = open)", () => {
    const end = templateDays(base({ range: { start: null, end: "2026-02-13" } })).days;
    expect(end).toHaveLength(10);
    expect(end[end.length - 1].date).toBe("2026-02-13");
    const both = templateDays(base({ range: { start: "2026-02-10", end: "2026-02-12" } })).days;
    expect(both.map((d) => d.date)).toEqual(["2026-02-10", "2026-02-11", "2026-02-12"]);
  });

  it("maps vacation / unpaid / sick to codes without times", () => {
    const absences = new Map<string, "vacation" | "unpaid" | "other" | "sick">([
      ["2026-02-10", "vacation"],
      ["2026-02-11", "unpaid"],
      ["2026-02-12", "sick"],
    ]);
    const { days } = templateDays(base({ absences }));
    const by = (d: string) => days.find((x) => x.date === d)!;
    for (const [d, code] of [["2026-02-10", "U"], ["2026-02-11", "UU"], ["2026-02-12", "K"]] as const) {
      expect(by(d).code).toBe(code);
      expect(by(d).startsAt).toBeNull();
      expect(by(d).endsAt).toBeNull();
      expect(by(d).pauseMinutes).toBeNull();
    }
    expect(days).toHaveLength(20);
  });

  it("'other' leave produces no day and a de-duplicated note", () => {
    const absences = new Map<string, "vacation" | "unpaid" | "other" | "sick">([
      ["2026-02-10", "other"],
      ["2026-02-11", "other"],
    ]);
    const { days, notes } = templateDays(base({ absences }));
    expect(days).toHaveLength(18);
    expect(days.find((d) => d.date === "2026-02-10")).toBeUndefined();
    expect(notes).toEqual(["other_leave"]);
  });

  it("marks holidays F without times; Dec 24 is an ordinary workday", () => {
    const dec = monthCalendar("2026-12", "mon_fri", "BE");
    const { days } = templateDays(base({ calendar: dec }));
    const f = days.find((d) => d.date === "2026-12-25")!;
    expect(f.code).toBe("F");
    expect(f.startsAt).toBeNull();
    const eve = days.find((d) => d.date === "2026-12-24")!;
    expect(eve.code).toBeNull();
    expect(eve.startsAt).toBe("06:00");
  });

  it("holiday wins over an absence on the same day", () => {
    const dec = monthCalendar("2026-12", "mon_fri", "BE");
    const { days } = templateDays(base({ calendar: dec, absences: new Map([["2026-12-25", "vacation"]]) }));
    expect(days.find((d) => d.date === "2026-12-25")!.code).toBe("F");
  });

  it("federalStateMissing adds the no_federal_state note", () => {
    const { notes } = templateDays(base({ federalStateMissing: true }));
    expect(notes).toEqual(["no_federal_state"]);
  });

  it("returns days sorted by date", () => {
    const shuffled = [...feb].reverse();
    const { days } = templateDays(base({ calendar: shuffled }));
    const dates = days.map((d) => d.date);
    expect(dates).toEqual([...dates].sort());
  });
});
