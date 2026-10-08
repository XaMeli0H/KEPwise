import { describe, expect, it } from "vitest";
import { avgFinding, dayFindings, type CheckInput, type Finding, type FindingCode } from "./checks";
import type { DayRecord } from "./model";

const rec = (p: Partial<DayRecord> & { date: string }): DayRecord => ({
  minutes: null,
  code: null,
  absentMinutes: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

/** Работа в обычный день февраля 2026: часы, без кода. */
const work = (date: string, minutes: number, p: Partial<DayRecord> = {}) => rec({ date, minutes, ...p });

const input = (p: Partial<CheckInput> = {}): CheckInput => {
  const days = p.days ?? [];
  return {
    month: "2026-02",
    days,
    closedDates: new Set(),
    savedCount: days.filter((d) => d.source !== "kepwise").length,
    workdays: new Set(),
    holidays: new Set(),
    range: { start: null, end: null },
    kepwiseAbsences: new Map(),
    today: "2026-03-15",
    ...p,
  };
};

const find = (fs: Finding[], code: FindingCode, date?: string) =>
  fs.filter((f) => f.code === code && (date === undefined || f.date === date));

describe("dayFindings — часы дня (ArbZG)", () => {
  it("660 минут → D-10H Е, без D-8H", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", 660)] }));
    expect(find(fs, "D-10H", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "E", params: expect.objectContaining({ netMinutes: 660 }) }),
    ]);
    expect(find(fs, "D-8H")).toEqual([]);
  });

  it("540 минут → D-8H И, без D-10H", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", 540)] }));
    expect(find(fs, "D-8H", "2026-02-10")).toEqual([expect.objectContaining({ severity: "I" })]);
    expect(find(fs, "D-10H")).toEqual([]);
  });

  it("ровно 480 и ровно 600 — без замечаний; день «0» — тоже", () => {
    const fs = dayFindings(input({ days: [work("2026-02-09", 480), work("2026-02-10", 600), work("2026-02-11", 0)] }));
    expect(find(fs, "D-10H")).toEqual([]);
    expect(find(fs, "D-8H").map((f) => f.date)).toEqual(["2026-02-10"]);
  });

  it("D-CODE: U и K с часами — Е; F с часами — нет", () => {
    const fs = dayFindings(
      input({
        days: [
          work("2026-02-10", 240, { code: "U" }),
          work("2026-02-11", 240, { code: "K" }),
          work("2026-02-12", 240, { code: "F" }),
        ],
        kepwiseAbsences: new Map([["2026-02-10", "vacation"], ["2026-02-11", "sick"]]),
      }),
    );
    expect(find(fs, "D-CODE").map((f) => [f.date, f.severity])).toEqual([
      ["2026-02-10", "E"],
      ["2026-02-11", "E"],
    ]);
  });
});

describe("dayFindings — календарь", () => {
  it("работа 2026-02-01 (вс) → D-SUNDAY П; в праздник — тоже", () => {
    const fs = dayFindings(
      input({
        holidays: new Set(["2026-02-17"]),
        days: [work("2026-02-01", 240), work("2026-02-17", 240, { code: "F" })],
      }),
    );
    expect(find(fs, "D-SUNDAY")).toEqual([
      expect.objectContaining({ date: "2026-02-01", severity: "W", params: { kind: "sunday" } }),
      expect.objectContaining({ date: "2026-02-17", severity: "W", params: { kind: "holiday" } }),
    ]);
  });

  it("воскресенье с «0» часов — без D-SUNDAY (работы нет)", () => {
    expect(find(dayFindings(input({ days: [work("2026-02-01", 0)] })), "D-SUNDAY")).toEqual([]);
  });

  it("код F с часами → D-SUNDAY, даже если даты нет в holidays; F без часов — нет", () => {
    const fs = dayFindings(input({ days: [work("2026-02-17", 240, { code: "F" }), rec({ date: "2026-02-18", code: "F" })] }));
    expect(find(fs, "D-SUNDAY")).toEqual([
      expect.objectContaining({ date: "2026-02-17", severity: "W", params: { kind: "holiday" } }),
    ]);
  });

  it("D-EMPTY: пустой пн при наличии сохранённых записей → есть; savedCount 0 → нет", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03"]);
    const fs = dayFindings(input({ workdays, days: [work("2026-02-03", 480)] }));
    expect(find(fs, "D-EMPTY")).toEqual([expect.objectContaining({ date: "2026-02-02", severity: "W" })]);
    expect(find(dayFindings(input({ workdays, days: [], savedCount: 0 })), "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY: savedCount 0 — даже когда в days есть виртуальные дни", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03"]);
    const fs = dayFindings(
      input({ workdays, savedCount: 0, days: [rec({ date: "2026-02-03", code: "K", source: "kepwise" })] }),
    );
    expect(find(fs, "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY: дата из closedDates и виртуальный день пустыми не считаются", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03", "2026-02-04"]);
    const fs = dayFindings(
      input({
        workdays,
        savedCount: 1,
        closedDates: new Set(["2026-02-02"]),
        days: [rec({ date: "2026-02-03", code: "U", source: "kepwise" })],
      }),
    );
    expect(find(fs, "D-EMPTY").map((f) => f.date)).toEqual(["2026-02-04"]);
  });

  it("D-EMPTY: savedCount 1, пустой прошедший день из closedDates — нет", () => {
    const fs = dayFindings(input({ workdays: new Set(["2026-02-02"]), savedCount: 1, closedDates: new Set(["2026-02-02"]) }));
    expect(find(fs, "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY в идущем месяце: только дни раньше сегодня — сегодняшний и будущие не пустые", () => {
    const workdays = new Set<string>();
    for (let d = 2; d <= 27; d++) {
      const date = `2026-02-${String(d).padStart(2, "0")}`;
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) workdays.add(date);
    }
    const fs = dayFindings(
      input({ today: "2026-02-10", workdays, days: [work("2026-02-02", 480), work("2026-02-03", 480)] }),
    );
    expect(find(fs, "D-EMPTY").map((f) => f.date)).toEqual(["2026-02-04", "2026-02-05", "2026-02-06", "2026-02-09"]);
  });

  it("D-EMPTY в будущем месяце (сегодня раньше его начала) — ни одного", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03", "2026-02-04"]);
    const fs = dayFindings(input({ today: "2026-01-20", workdays, days: [work("2026-02-03", 480)] }));
    expect(find(fs, "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY: не за пределами занятости, не в праздник, не в день с X", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"]);
    const fs = dayFindings(
      input({
        workdays,
        holidays: new Set(["2026-02-04"]),
        range: { start: "2026-02-03", end: null },
        days: [rec({ date: "2026-02-03", code: "X" }), work("2026-02-05", 480)],
      }),
    );
    expect(find(fs, "D-EMPTY")).toEqual([]);
  });

  it("WE 2026-02-03 (вт, рабочий) → D-WE П; WE в субботу — нет", () => {
    const fs = dayFindings(
      input({
        workdays: new Set(["2026-02-03"]),
        days: [rec({ date: "2026-02-03", code: "WE" }), rec({ date: "2026-02-07", code: "WE" })],
      }),
    );
    expect(find(fs, "D-WE")).toEqual([expect.objectContaining({ date: "2026-02-03", severity: "W" })]);
  });

  it("запись после range.end → D-OUT П; до начала — тоже", () => {
    const fs = dayFindings(
      input({
        range: { start: "2026-02-05", end: "2026-02-20" },
        days: [work("2026-02-03", 480), work("2026-02-10", 480), work("2026-02-23", 480)],
      }),
    );
    expect(find(fs, "D-OUT").map((f) => [f.date, f.severity])).toEqual([
      ["2026-02-03", "W"],
      ["2026-02-23", "W"],
    ]);
  });
});

describe("dayFindings — отсутствия KEPwise", () => {
  it("сохранённый день 480 минут без кода на дате отпуска → D-ABS work_on_absence", () => {
    const fs = dayFindings(input({ kepwiseAbsences: new Map([["2026-02-10", "vacation"]]), days: [work("2026-02-10", 480)] }));
    expect(find(fs, "D-ABS", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "W", params: { reason: "work_on_absence", kind: "vacation" } }),
    ]);
  });

  it("K без больничного в KEPwise → D-ABS; K при больничном — нет", () => {
    const fs = dayFindings(
      input({
        kepwiseAbsences: new Map([["2026-02-11", "sick"]]),
        days: [rec({ date: "2026-02-10", code: "K" }), rec({ date: "2026-02-11", code: "K" })],
      }),
    );
    expect(find(fs, "D-ABS")).toEqual([
      expect.objectContaining({ date: "2026-02-10", severity: "W", params: { reason: "code_without_record", code: "K" } }),
    ]);
  });

  it("U без отпуска в KEPwise → D-ABS", () => {
    const fs = dayFindings(input({ days: [rec({ date: "2026-02-10", code: "U" })] }));
    expect(find(fs, "D-ABS")).toEqual([expect.objectContaining({ date: "2026-02-10", params: { reason: "code_without_record", code: "U" } })]);
  });

  it("часы без кода на дату больничного (ввели поверх виртуальной K) → D-ABS work_on_absence", () => {
    const fs = dayFindings(input({ kepwiseAbsences: new Map([["2026-02-10", "sick"]]), days: [work("2026-02-10", 480)] }));
    expect(find(fs, "D-ABS")).toEqual([
      expect.objectContaining({ date: "2026-02-10", params: { reason: "work_on_absence", kind: "sick" } }),
    ]);
  });

  it("K с часами при больничном больше не «законная работа» → D-ABS", () => {
    const fs = dayFindings(input({ kepwiseAbsences: new Map([["2026-02-10", "sick"]]), days: [work("2026-02-10", 180, { code: "K" })] }));
    expect(find(fs, "D-ABS")).toEqual([
      expect.objectContaining({ date: "2026-02-10", params: { reason: "work_on_absence", kind: "sick" } }),
    ]);
  });

  it("виртуальные дни: D-ABS не считается, даже без отсутствия под рукой", () => {
    const fs = dayFindings(
      input({
        kepwiseAbsences: new Map([["2026-02-10", "vacation"]]),
        savedCount: 1,
        days: [
          rec({ date: "2026-02-10", code: "U", source: "kepwise" }),
          rec({ date: "2026-02-11", code: "K", source: "kepwise" }),
        ],
      }),
    );
    expect(find(fs, "D-ABS")).toEqual([]);
  });

  it("X (скрыто маской): ни D-ABS, ни D-CODE, ни D-EMPTY", () => {
    const fs = dayFindings(
      input({
        workdays: new Set(["2026-02-10", "2026-02-11"]),
        kepwiseAbsences: new Map([["2026-02-10", "sick"]]),
        days: [rec({ date: "2026-02-10", code: "X" }), work("2026-02-11", 480)],
      }),
    );
    expect(fs.filter((f) => f.date === "2026-02-10")).toEqual([]);
  });
});

describe("avgFinding (M-AVG6, § 3 ArbZG)", () => {
  const month = (m: string, perWerktag: number, werktage = 24, recordCount = 20) => ({
    month: m,
    workedMinutes: perWerktag * werktage,
    recordCount,
    werktage,
  });
  const six = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];

  it("6 месяцев по 500 мин/Werktag → Е", () => {
    expect(avgFinding({ month: "2026-06", history: six.map((m) => month(m, 500)) })).toEqual(
      expect.objectContaining({ code: "M-AVG6", severity: "E", params: expect.objectContaining({ months: 6, avgMinutes: 500 }) }),
    );
  });
  it("2 месяца по 500 → П, прогноз по 2 месяцам", () => {
    expect(avgFinding({ month: "2026-06", history: [month("2026-05", 500), month("2026-06", 500)] })).toEqual(
      expect.objectContaining({ code: "M-AVG6", severity: "W", params: expect.objectContaining({ months: 2 }) }),
    );
  });
  it("6 месяцев по 470 → null", () => {
    expect(avgFinding({ month: "2026-06", history: six.map((m) => month(m, 470)) })).toBeNull();
  });
  it("месяцы без записей не считаются", () => {
    const history = [...six.slice(0, 3).map((m) => month(m, 0, 24, 0)), ...six.slice(3).map((m) => month(m, 500))];
    expect(avgFinding({ month: "2026-06", history })).toEqual(expect.objectContaining({ severity: "W", params: expect.objectContaining({ months: 3 }) }));
  });
  it("окно — 6 календарных месяцев до целевого: пустой январь не заменяется ноябрём", () => {
    const history = [
      month("2025-11", 500),
      month("2025-12", 500),
      month("2026-01", 0, 24, 0),
      ...["2026-02", "2026-03", "2026-04", "2026-05", "2026-06"].map((m) => month(m, 500)),
    ];
    expect(avgFinding({ month: "2026-06", history })).toEqual(
      expect.objectContaining({ severity: "W", params: expect.objectContaining({ months: 5 }) }),
    );
  });
  it("месяцы после целевого не считаются", () => {
    expect(avgFinding({ month: "2026-01", history: [month("2026-01", 470), month("2026-02", 900)] })).toBeNull();
  });
  it("нет данных или нет Werktage — null", () => {
    expect(avgFinding({ month: "2026-06", history: [] })).toBeNull();
    expect(avgFinding({ month: "2026-06", history: [month("2026-06", 500, 0)] })).toBeNull();
  });
});
