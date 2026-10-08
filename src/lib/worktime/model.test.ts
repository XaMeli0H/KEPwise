import { describe, expect, it } from "vitest";
import {
  absenceMinutes,
  CODE_RULES,
  dailyContractMinutes,
  dayError,
  monthMembers,
  type DayEntry,
  type DayRecord,
  type MemberInput,
} from "./model";

const entry = (p: Partial<DayEntry> = {}): DayEntry => ({
  date: "2026-02-10",
  minutes: null,
  code: null,
  absentMinutes: null,
  ...p,
});
const rec = (p: Partial<DayRecord> = {}): DayRecord => ({
  ...entry(),
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

describe("CODE_RULES", () => {
  it("совпадает с § 3.1", () => {
    expect(CODE_RULES).toEqual({
      K: { paid: true, fullDay: true, times: "forbidden" },
      U: { paid: true, fullDay: true, times: "forbidden" },
      UU: { paid: false, fullDay: true, times: "forbidden" },
      F: { paid: true, fullDay: true, times: "worked" },
      SA: { paid: false, fullDay: false, times: "partial" },
      SU: { paid: true, fullDay: false, times: "partial" },
      WE: { paid: false, fullDay: true, times: "forbidden" },
      FREI: { paid: false, fullDay: true, times: "forbidden" },
    });
  });
});

describe("dayError", () => {
  it("U с часами — code_with_hours", () => {
    expect(dayError(entry({ code: "U", minutes: 480 }))).toBe("code_with_hours");
  });
  it("U с нулём часов — можно", () => {
    expect(dayError(entry({ code: "U", minutes: 0 }))).toBeNull();
  });
  it("K, WE, FREI с часами — code_with_hours (больничный — целый день без работы)", () => {
    for (const code of ["K", "UU", "WE", "FREI"] as const) {
      expect(dayError(entry({ code, minutes: 180 }))).toBe("code_with_hours");
    }
  });
  it("K с нулём часов и F с часами — можно", () => {
    expect(dayError(entry({ code: "K", minutes: 0 }))).toBeNull();
    expect(dayError(entry({ code: "F", minutes: 180 }))).toBeNull();
  });
  it("X (скрытый больничный) с часами — code_with_hours, как у K", () => {
    expect(dayError(entry({ code: "X", minutes: 180 }))).toBe("code_with_hours");
    expect(dayError(entry({ code: "X", minutes: 0 }))).toBeNull();
  });
  it("absentMinutes без SA/SU — absent_without_code", () => {
    expect(dayError(entry({ code: "K", absentMinutes: 0 }))).toBe("absent_without_code");
    expect(dayError(entry({ code: null, absentMinutes: 0 }))).toBe("absent_without_code");
    expect(dayError(entry({ absentMinutes: 60 }))).toBe("absent_without_code");
  });
  it("SU с absentMinutes и часами — можно", () => {
    expect(dayError(entry({ code: "SU", absentMinutes: 120, minutes: 420 }))).toBeNull();
  });
  it("пустой день и X — без ошибок", () => {
    expect(dayError(entry())).toBeNull();
    expect(dayError(entry({ code: "X" }))).toBeNull();
  });
});

describe("dailyContractMinutes", () => {
  it("делит на 5 или 6", () => {
    expect(dailyContractMinutes(40, "mon_fri")).toBe(480);
    expect(dailyContractMinutes(40, "mon_sat")).toBe(400);
  });
  it("нет часов — null", () => {
    expect(dailyContractMinutes(null, "mon_fri")).toBeNull();
  });
});

describe("absenceMinutes", () => {
  it("U без времени — по договору", () => {
    expect(absenceMinutes(rec({ code: "U" }), 480)).toBe(480);
  });
  it("UU — 0", () => {
    expect(absenceMinutes(rec({ code: "UU" }), 480)).toBe(0);
  });
  it("SU — absentMinutes", () => {
    expect(absenceMinutes(rec({ code: "SU", absentMinutes: 120, minutes: 420 }), 480)).toBe(120);
  });
  it("K — всегда по договору; F с часами — 0, без часов — по договору", () => {
    expect(absenceMinutes(rec({ code: "K", minutes: 180 }), 480)).toBe(480);
    expect(absenceMinutes(rec({ code: "F", minutes: 180 }), 480)).toBe(0);
    expect(absenceMinutes(rec({ code: "F" }), 480)).toBe(480);
    expect(absenceMinutes(rec({ code: "K" }), 480)).toBe(480);
    expect(absenceMinutes(rec({ code: "K", minutes: 0 }), 480)).toBe(480);
  });
  it("неоплачиваемые и пустой день — 0", () => {
    for (const code of ["SA", "WE", "FREI", null] as const) {
      expect(absenceMinutes(rec({ code }), 480)).toBe(0);
    }
  });
  it("нет договора — null", () => {
    expect(absenceMinutes(rec({ code: "U" }), null)).toBeNull();
    expect(absenceMinutes(rec({ code: "F" }), null)).toBeNull();
  });
  it("X (скрыто маской) — не посчитать", () => {
    expect(absenceMinutes(rec({ code: "X" }), 480)).toBeNull();
  });
});

describe("monthMembers", () => {
  const m = (p: Partial<MemberInput> & { id: string }): MemberInput => ({
    start: null,
    end: null,
    tracking: true,
    addedManually: false,
    hasDays: false,
    ...p,
  });
  const run = (p: Partial<MemberInput> & { id: string }) => monthMembers([m(p)], "2026-02");

  it("начало после месяца — нет", () => {
    expect(run({ id: "a", start: "2026-03-01" }).included).toEqual([]);
  });
  it("открытое начало, конец в месяце (архив) — да", () => {
    expect(run({ id: "a", end: "2026-02-15" }).included).toEqual(["a"]);
  });
  it("начало стажировки в месяце — да", () => {
    expect(run({ id: "a", start: "2026-02-20" }).included).toEqual(["a"]);
  });
  it("конец до месяца: без дней — нет, с днями — да", () => {
    expect(run({ id: "a", end: "2026-01-31" }).included).toEqual([]);
    expect(run({ id: "a", end: "2026-01-31", hasDays: true }).included).toEqual(["a"]);
  });
  it("добавлен руками — да", () => {
    expect(run({ id: "a", end: "2026-01-31", addedManually: true }).included).toEqual(["a"]);
  });
  it("полностью открытая занятость — да", () => {
    expect(run({ id: "a" }).included).toEqual(["a"]);
  });
  it("границы месяца включительно", () => {
    expect(run({ id: "a", start: "2026-02-28" }).included).toEqual(["a"]);
    expect(run({ id: "a", end: "2026-02-01" }).included).toEqual(["a"]);
  });
  it("tracking=false — в trackingOff, не в included", () => {
    expect(run({ id: "a", tracking: false })).toEqual({ included: [], trackingOff: ["a"] });
  });
  it("tracking=false, но вне месяца — нигде", () => {
    expect(run({ id: "a", tracking: false, start: "2026-03-01" })).toEqual({ included: [], trackingOff: [] });
  });
});
