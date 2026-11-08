import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import type { KepwiseAbsence } from "./checks";
import type { DayRecord } from "./model";
import { absenceMap, type PayloadAbsence } from "./view";
import { virtualDays, type VirtualInput } from "./virtual";

// Октябрь 2026, Берлин. 01.10 — четверг, 03.10 — суббота и праздник (Tag der Deutschen Einheit).
const MONTH = "2026-10";
const EMP = "00000000-0000-4000-8000-000000000001";
const monFri = new Set(monthCalendar(MONTH, "mon_fri", "BE").map((c) => c.day));
const monSat = new Set(monthCalendar(MONTH, "mon_sat", "BE").map((c) => c.day));

const abs = (starts_on: string, ends_on: string | null, kind: KepwiseAbsence): PayloadAbsence => ({
  employee_id: EMP,
  starts_on,
  ends_on,
  kind,
});

const saved = (date: string, p: Partial<DayRecord> = {}): DayRecord => ({
  date,
  minutes: 480,
  code: null,
  absentMinutes: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

const input = (p: Partial<VirtualInput> & { list?: PayloadAbsence[] } = {}): VirtualInput => {
  const { list = [], ...rest } = p;
  return {
    month: MONTH,
    workdays: monFri,
    holidays: new Set(),
    range: { start: "2025-01-01", end: null },
    absences: absenceMap(list, EMP, MONTH),
    saved: {},
    masked: false,
    ...rest,
  };
};

const codes = (days: Record<string, DayRecord>) =>
  Object.fromEntries(Object.entries(days).map(([d, r]) => [d, r.code]));

describe("virtualDays", () => {
  it("больничный 05–09.10, неделя ÷5 → K на пн–пт, сб/вс нет", () => {
    const { days, closedDates } = virtualDays(input({ list: [abs("2026-10-05", "2026-10-11", "sick")] }));
    expect(codes(days)).toEqual({
      "2026-10-05": "K",
      "2026-10-06": "K",
      "2026-10-07": "K",
      "2026-10-08": "K",
      "2026-10-09": "K",
    });
    expect(days["2026-10-05"]).toEqual({
      date: "2026-10-05",
      minutes: null,
      code: "K",
      absentMinutes: null,
      source: "kepwise",
      confirmed: true,
      edited: false,
    });
    expect(closedDates.size).toBe(0);
  });

  it("больничный без конца → K только в день начала", () => {
    const { days } = virtualDays(input({ list: [abs("2026-10-05", null, "sick")] }));
    expect(codes(days)).toEqual({ "2026-10-05": "K" });
  });

  it("праздник 03.10 сильнее отпуска 01–09.10; только рабочие дни", () => {
    const { days } = virtualDays(
      input({ workdays: monSat, holidays: new Set(["2026-10-03"]), list: [abs("2026-10-01", "2026-10-09", "vacation")] }),
    );
    expect(codes(days)).toEqual({
      "2026-10-01": "U",
      "2026-10-02": "U",
      "2026-10-03": "F",
      "2026-10-05": "U",
      "2026-10-06": "U",
      "2026-10-07": "U",
      "2026-10-08": "U",
      "2026-10-09": "U",
    });
  });

  it("отпуск и больничный на одной дате → K", () => {
    const { days } = virtualDays(
      input({ list: [abs("2026-10-05", "2026-10-05", "vacation"), abs("2026-10-05", "2026-10-05", "sick")] }),
    );
    expect(codes(days)).toEqual({ "2026-10-05": "K" });
  });

  it("за свой счёт → UU", () => {
    const { days } = virtualDays(input({ list: [abs("2026-10-05", "2026-10-05", "unpaid")] }));
    expect(codes(days)).toEqual({ "2026-10-05": "UU" });
  });

  it("Elternzeit → кода нет, день закрыт (как «прочее»: у табеля нет кода EZ)", () => {
    const { days, closedDates } = virtualDays(input({ list: [abs("2026-10-05", "2026-10-05", "parental")] }));
    expect(codes(days)).toEqual({});
    expect([...closedDates]).toEqual(["2026-10-05"]);
  });

  it("сохранённый день с часами на дате отпуска → виртуального нет", () => {
    const { days } = virtualDays(
      input({ list: [abs("2026-10-05", "2026-10-06", "vacation")], saved: { "2026-10-05": saved("2026-10-05") } }),
    );
    expect(codes(days)).toEqual({ "2026-10-06": "U" });
  });

  it("неподтверждённый день шаблона на дате больничного → виртуальная K", () => {
    const { days } = virtualDays(
      input({
        list: [abs("2026-10-05", "2026-10-05", "sick")],
        saved: {
          "2026-10-05": saved("2026-10-05", { source: "template", confirmed: false }),
          "2026-10-06": saved("2026-10-06", { source: "template", confirmed: false }),
        },
      }),
    );
    expect(codes(days)).toEqual({ "2026-10-05": "K" });
  });

  it("подтверждённый день шаблона сильнее виртуального", () => {
    const { days } = virtualDays(
      input({
        list: [abs("2026-10-05", "2026-10-05", "sick")],
        saved: { "2026-10-05": saved("2026-10-05", { source: "template", confirmed: true }) },
      }),
    );
    expect(days).toEqual({});
  });

  it("other → записи нет, дата в closedDates", () => {
    const { days, closedDates } = virtualDays(input({ list: [abs("2026-10-05", "2026-10-06", "other")] }));
    expect(days).toEqual({});
    expect([...closedDates].sort()).toEqual(["2026-10-05", "2026-10-06"]);
  });

  it("неподтверждённый день шаблона в праздник без отсутствия остаётся видимым (confirm его подтвердит)", () => {
    const tpl = saved("2026-10-05", { source: "template", confirmed: false });
    const { days, closedDates, hiddenSaved } = virtualDays(
      input({ holidays: new Set(["2026-10-05"]), saved: { "2026-10-05": tpl } }),
    );
    expect(days).toEqual({});
    expect(closedDates.size).toBe(0);
    expect(hiddenSaved.size).toBe(0);
  });

  it("неподтверждённый день шаблона в праздник с отпуском → виртуальная F (confirm сотрёт запись)", () => {
    const { days, hiddenSaved } = virtualDays(
      input({
        holidays: new Set(["2026-10-05"]),
        list: [abs("2026-10-05", "2026-10-05", "vacation")],
        saved: { "2026-10-05": saved("2026-10-05", { source: "template", confirmed: false }) },
      }),
    );
    expect(codes(days)).toEqual({ "2026-10-05": "F" });
    expect(hiddenSaved.size).toBe(0);
  });

  it("неподтверждённый день шаблона на дате other → дата закрыта, запись скрыта (confirm её сотрёт)", () => {
    const { days, closedDates, hiddenSaved } = virtualDays(
      input({
        list: [abs("2026-10-05", "2026-10-05", "other")],
        saved: { "2026-10-05": saved("2026-10-05", { source: "template", confirmed: false }) },
      }),
    );
    expect(days).toEqual({});
    expect([...closedDates]).toEqual(["2026-10-05"]);
    expect([...hiddenSaved]).toEqual(["2026-10-05"]);
  });

  it("подтверждённый день на дате other — виден, не закрыт", () => {
    const { closedDates, hiddenSaved } = virtualDays(
      input({ list: [abs("2026-10-05", "2026-10-05", "other")], saved: { "2026-10-05": saved("2026-10-05") } }),
    );
    expect(closedDates.size).toBe(0);
    expect(hiddenSaved.size).toBe(0);
  });

  it("маска: hidden → X", () => {
    const { days } = virtualDays(input({ masked: true, list: [abs("2026-10-05", "2026-10-05", "hidden")] }));
    expect(codes(days)).toEqual({ "2026-10-05": "X" });
  });

  it("дата до начала занятости → записи нет", () => {
    const { days } = virtualDays(
      input({ range: { start: "2026-10-06", end: null }, list: [abs("2026-10-05", "2026-10-06", "vacation")] }),
    );
    expect(codes(days)).toEqual({ "2026-10-06": "U" });
  });

  it("дата после конца занятости → записи нет", () => {
    const { days } = virtualDays(
      input({ range: { start: null, end: "2026-10-05" }, list: [abs("2026-10-05", "2026-10-06", "vacation")] }),
    );
    expect(codes(days)).toEqual({ "2026-10-05": "U" });
  });
});

describe("absenceMap", () => {
  it("hidden по рангу как sick", () => {
    const m = absenceMap([abs("2026-10-05", "2026-10-05", "hidden"), abs("2026-10-05", "2026-10-05", "vacation")], EMP, MONTH);
    expect(m.get("2026-10-05")).toBe("hidden");
  });
  it("больничный без конца, начавшийся до месяца, в месяц не попадает", () => {
    expect(absenceMap([abs("2026-09-20", null, "sick")], EMP, MONTH).size).toBe(0);
  });
});
