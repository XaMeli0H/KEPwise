import { describe, expect, it } from "vitest";
import { avgFinding, dayFindings, type CheckInput, type Finding, type FindingCode } from "./checks";
import { netMinutes, type DayRecord } from "./model";

const rec = (p: Partial<DayRecord> & { date: string }): DayRecord => {
  const r: DayRecord = {
    startsAt: null,
    endsAt: null,
    pauseMinutes: null,
    code: null,
    absentMinutes: null,
    writtenMinutes: null,
    recordedOn: null,
    netMinutes: null,
    source: "manual",
    confirmed: true,
    edited: false,
    ...p,
  };
  if (p.netMinutes === undefined) r.netMinutes = netMinutes(r.startsAt, r.endsAt, r.pauseMinutes);
  return r;
};

/** Работа в обычный вторник февраля 2026. */
const work = (date: string, startsAt: string, endsAt: string, pauseMinutes: number | null, p: Partial<DayRecord> = {}) =>
  rec({ date, startsAt, endsAt, pauseMinutes, ...p });

const input = (p: Partial<CheckInput> = {}): CheckInput => ({
  month: "2026-02",
  days: [],
  prevDayEnd: null,
  workdays: new Set(),
  holidays: new Set(),
  range: { start: null, end: null },
  kepwiseAbsences: new Map(),
  writtenTotal: null,
  today: "2026-03-15",
  ...p,
});

const find = (fs: Finding[], code: FindingCode, date?: string) =>
  fs.filter((f) => f.code === code && (date === undefined || f.date === date));

describe("dayFindings — время дня (ArbZG)", () => {
  it("05:00–16:30, пауза 15 (net 675): D-BREAK и D-10H, оба Е", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", "05:00", "16:30", 15)] }));
    expect(find(fs, "D-BREAK", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "E", params: expect.objectContaining({ requiredMinutes: 45, pauseMinutes: 15 }) }),
    ]);
    expect(find(fs, "D-10H", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "E", params: expect.objectContaining({ netMinutes: 675 }) }),
    ]);
    // > 10 ч уже нарушение; «больше 8 ч» поверх него — шум.
    expect(find(fs, "D-8H")).toEqual([]);
  });

  it("06:30–16:30, пауза 45 (net 555): нет D-BREAK, есть D-8H И", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", "06:30", "16:30", 45)] }));
    expect(find(fs, "D-BREAK")).toEqual([]);
    expect(find(fs, "D-10H")).toEqual([]);
    expect(find(fs, "D-8H", "2026-02-10")).toEqual([expect.objectContaining({ severity: "I" })]);
  });

  it("D-BREAK: > 6 ч с паузой < 30", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", "06:00", "13:00", 20)] }));
    expect(find(fs, "D-BREAK")).toEqual([
      expect.objectContaining({ severity: "E", params: expect.objectContaining({ requiredMinutes: 30 }) }),
    ]);
    // ровно 6 ч без паузы — можно
    expect(find(dayFindings(input({ days: [work("2026-02-10", "06:00", "12:00", null)] })), "D-BREAK")).toEqual([]);
  });

  it("D-PART: одно из Beginn/Ende без кода — Е; с кодом — нет", () => {
    const fs = dayFindings(
      input({ days: [rec({ date: "2026-02-10", startsAt: "06:00" }), rec({ date: "2026-02-11", endsAt: "14:00", code: "SA", absentMinutes: 60 })] }),
    );
    expect(find(fs, "D-PART")).toEqual([expect.objectContaining({ date: "2026-02-10", severity: "E" })]);
  });

  it("D-CODE: U с временем — Е; K с временем — нет", () => {
    const fs = dayFindings(
      input({
        days: [work("2026-02-10", "06:00", "10:00", null, { code: "U" }), work("2026-02-11", "06:00", "10:00", null, { code: "K" })],
        kepwiseAbsences: new Map([["2026-02-10", "vacation"], ["2026-02-11", "sick"]]),
      }),
    );
    expect(find(fs, "D-CODE")).toEqual([expect.objectContaining({ date: "2026-02-10", severity: "E" })]);
  });
});

describe("dayFindings — Dauer с листа", () => {
  it("Dauer 600 при net 555 → D-DAUER П", () => {
    const fs = dayFindings(input({ days: [work("2026-02-10", "06:30", "16:30", 45, { writtenMinutes: 600 })] }));
    expect(find(fs, "D-DAUER", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "W", params: { writtenMinutes: 600, netMinutes: 555 } }),
    ]);
    expect(find(fs, "D-DAUER-MONTH")).toEqual([]);
  });

  it("во всех рабочих строках Dauer = net + 60 → одно D-DAUER-MONTH, без построчных", () => {
    const fs = dayFindings(
      input({
        days: [
          work("2026-02-09", "06:00", "15:00", 60, { writtenMinutes: 540 }),
          work("2026-02-10", "06:00", "14:00", 60, { writtenMinutes: 480 }),
          work("2026-02-11", "07:00", "15:30", 60, { writtenMinutes: 510 }),
          rec({ date: "2026-02-12", code: "U", writtenMinutes: 480 }), // без времени — не сравнивается
        ],
      }),
    );
    expect(find(fs, "D-DAUER")).toEqual([]);
    expect(find(fs, "D-DAUER-MONTH")).toEqual([
      expect.objectContaining({ severity: "W", params: { deltaMinutes: 60 } }),
    ]);
  });

  it("разница не везде одинакова → построчные D-DAUER", () => {
    const fs = dayFindings(
      input({
        days: [
          work("2026-02-09", "06:00", "15:00", 60, { writtenMinutes: 540 }),
          work("2026-02-10", "06:00", "14:00", 60, { writtenMinutes: 420 }),
          work("2026-02-11", "07:00", "15:30", 60, { writtenMinutes: 450 }),
        ],
      }),
    );
    expect(find(fs, "D-DAUER").map((f) => f.date)).toEqual(["2026-02-09"]);
    expect(find(fs, "D-DAUER-MONTH")).toEqual([]);
  });

  it("M-SUM: Summe на листе 9825 при сумме строк 9975 → П", () => {
    // 21 день × 475 = 9975
    const days = Array.from({ length: 21 }, (_, i) => work(`2026-02-${String(i + 2).padStart(2, "0")}`, "06:00", "14:05", 10));
    const fs = dayFindings(input({ days, writtenTotal: 9825 }));
    expect(find(fs, "M-SUM")).toEqual([
      expect.objectContaining({ severity: "W", params: { writtenTotal: 9825, rowsTotal: 9975 } }),
    ]);
    expect(find(dayFindings(input({ days, writtenTotal: 9975 })), "M-SUM")).toEqual([]);
    expect(find(dayFindings(input({ days, writtenTotal: null })), "M-SUM")).toEqual([]);
  });
});

describe("dayFindings — отдых (§ 5 ArbZG)", () => {
  it("prevDayEnd 23:00 → Beginn 08:00: D-REST Е (540)", () => {
    const fs = dayFindings(
      input({ prevDayEnd: { date: "2026-01-31", startsAt: "15:00", endsAt: "23:00" }, days: [work("2026-02-01", "08:00", "12:00", null)] }),
    );
    expect(find(fs, "D-REST", "2026-02-01")).toEqual([
      expect.objectContaining({ severity: "E", params: { restMinutes: 540 } }),
    ]);
  });

  it("21:30 → 08:00: D-REST П (630)", () => {
    const fs = dayFindings(
      input({ prevDayEnd: { date: "2026-01-31", startsAt: "13:30", endsAt: "21:30" }, days: [work("2026-02-01", "08:00", "12:00", null)] }),
    );
    expect(find(fs, "D-REST")).toEqual([expect.objectContaining({ severity: "W", params: { restMinutes: 630 } })]);
  });

  it("внутри месяца: предыдущая строка, а не prevDayEnd; ровно 11 ч — без замечания, ровно 10 ч — П", () => {
    const fs = dayFindings(
      input({
        prevDayEnd: { date: "2026-01-31", startsAt: "15:00", endsAt: "23:00" },
        days: [work("2026-02-09", "06:00", "19:00", 60), work("2026-02-10", "06:00", "20:00", 60), work("2026-02-11", "06:00", "14:00", 30)],
      }),
    );
    expect(find(fs, "D-REST").map((f) => [f.date, f.severity, f.params?.restMinutes])).toEqual([["2026-02-11", "W", 600]]);
  });

  it("ночная смена прошлого месяца (Ende раньше Beginn) — конец на следующий день", () => {
    const fs = dayFindings(
      input({
        prevDayEnd: { date: "2026-01-31", startsAt: "22:00", endsAt: "06:00" },
        days: [work("2026-02-01", "14:00", "18:00", null)],
      }),
    );
    expect(find(fs, "D-REST")).toEqual([expect.objectContaining({ severity: "E", params: { restMinutes: 480 } })]);
  });

  it("проба: ночная смена 31.01 до 06:00 → 01.02 с 14:00 — отдых 480, D-REST Е", () => {
    const fs = dayFindings(
      input({ prevDayEnd: { date: "2026-01-31", startsAt: "22:00", endsAt: "06:00" }, days: [work("2026-02-01", "14:00", "18:00", null)] }),
    );
    expect(find(fs, "D-REST", "2026-02-01")).toEqual([expect.objectContaining({ severity: "E", params: { restMinutes: 480 } })]);
  });

  it("prevDayEnd без Beginn (startsAt null) — конец в тот же день", () => {
    const fs = dayFindings(
      input({ prevDayEnd: { date: "2026-01-31", startsAt: null, endsAt: "23:00" }, days: [work("2026-02-01", "08:00", "12:00", null)] }),
    );
    expect(find(fs, "D-REST")).toEqual([expect.objectContaining({ severity: "E", params: { restMinutes: 540 } })]);
  });

  it("ночная смена внутри месяца", () => {
    const fs = dayFindings(
      input({ days: [work("2026-02-09", "22:00", "06:00", 30), work("2026-02-10", "15:00", "20:00", null)] }),
    );
    expect(find(fs, "D-REST", "2026-02-10")).toEqual([
      expect.objectContaining({ severity: "E", params: { restMinutes: 540 } }),
    ]);
  });
});

describe("dayFindings — календарь", () => {
  it("ночная смена 31.01 22:00–06:00 считается к 31.01 (суббота): нет D-SUNDAY, нет D-OUT", () => {
    const fs = dayFindings(
      input({ month: "2026-01", range: { start: null, end: "2026-01-31" }, days: [work("2026-01-31", "22:00", "06:00", 30)] }),
    );
    expect(find(fs, "D-SUNDAY")).toEqual([]);
    expect(find(fs, "D-OUT")).toEqual([]);
    expect(fs.every((f) => f.date === undefined || f.date === "2026-01-31")).toBe(true);
  });

  it("работа 2026-02-01 (вс) → D-SUNDAY П; в праздник — тоже", () => {
    const fs = dayFindings(
      input({
        holidays: new Set(["2026-02-17"]),
        days: [work("2026-02-01", "08:00", "12:00", null), work("2026-02-17", "08:00", "12:00", null, { code: "F" })],
      }),
    );
    expect(find(fs, "D-SUNDAY")).toEqual([
      expect.objectContaining({ date: "2026-02-01", severity: "W", params: { kind: "sunday" } }),
      expect.objectContaining({ date: "2026-02-17", severity: "W", params: { kind: "holiday" } }),
    ]);
  });

  it("код F с временем → D-SUNDAY, даже если даты нет в holidays (земля не указана)", () => {
    const fs = dayFindings(input({ days: [work("2026-02-17", "08:00", "12:00", null, { code: "F" }), rec({ date: "2026-02-18", code: "F" })] }));
    expect(find(fs, "D-SUNDAY")).toEqual([
      expect.objectContaining({ date: "2026-02-17", severity: "W", params: { kind: "holiday" } }),
    ]);
  });

  it("пустой пн 2026-02-02 при наличии других записей → D-EMPTY; при нуле записей — нет", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03"]);
    const fs = dayFindings(input({ workdays, days: [work("2026-02-03", "06:00", "14:00", 30)] }));
    expect(find(fs, "D-EMPTY")).toEqual([expect.objectContaining({ date: "2026-02-02", severity: "W" })]);
    expect(find(dayFindings(input({ workdays, days: [] })), "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY в идущем месяце: только дни раньше сегодня — сегодняшний и будущие не пустые", () => {
    // Февраль 2026, сегодня 10.02 (вт): внесены 02.02 и 03.02. Пустые прошедшие будни —
    // 04.–06.02 и 09.02; 10.02 ещё идёт, 11.–27.02 не наступили.
    const workdays = new Set<string>();
    for (let d = 2; d <= 27; d++) {
      const date = `2026-02-${String(d).padStart(2, "0")}`;
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) workdays.add(date);
    }
    const fs = dayFindings(
      input({
        today: "2026-02-10",
        workdays,
        days: [work("2026-02-02", "06:00", "14:00", 30), work("2026-02-03", "06:00", "14:00", 30)],
      }),
    );
    expect(find(fs, "D-EMPTY").map((f) => f.date)).toEqual(["2026-02-04", "2026-02-05", "2026-02-06", "2026-02-09"]);
    expect(find(fs, "D-EMPTY").filter((f) => (f.date ?? "") >= "2026-02-10")).toEqual([]);
  });

  it("D-EMPTY в будущем месяце (сегодня раньше его начала) — ни одного", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03", "2026-02-04"]);
    const fs = dayFindings(input({ today: "2026-01-20", workdays, days: [work("2026-02-03", "06:00", "14:00", 30)] }));
    expect(find(fs, "D-EMPTY")).toEqual([]);
  });

  it("D-EMPTY: не за пределами занятости, не в праздник, не в день с X", () => {
    const workdays = new Set(["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"]);
    const fs = dayFindings(
      input({
        workdays,
        holidays: new Set(["2026-02-04"]),
        range: { start: "2026-02-03", end: null },
        days: [rec({ date: "2026-02-03", code: "X" }), work("2026-02-05", "06:00", "14:00", 30)],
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
        days: [work("2026-02-03", "06:00", "14:00", 30), work("2026-02-10", "06:00", "14:00", 30), work("2026-02-23", "06:00", "14:00", 30)],
      }),
    );
    expect(find(fs, "D-OUT").map((f) => [f.date, f.severity])).toEqual([
      ["2026-02-03", "W"],
      ["2026-02-23", "W"],
    ]);
  });
});

describe("dayFindings — отсутствия KEPwise", () => {
  it("отпуск KEPwise на дату с часами → D-ABS", () => {
    const fs = dayFindings(
      input({ kepwiseAbsences: new Map([["2026-02-10", "vacation"]]), days: [work("2026-02-10", "06:00", "14:00", 30)] }),
    );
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

  it("K с временем при больничном (работал до болезни) — без D-ABS", () => {
    const fs = dayFindings(
      input({ kepwiseAbsences: new Map([["2026-02-10", "sick"]]), days: [work("2026-02-10", "06:00", "09:00", null, { code: "K" })] }),
    );
    expect(find(fs, "D-ABS")).toEqual([]);
  });

  it("X (скрыто маской): ни D-ABS, ни D-CODE, ни D-EMPTY", () => {
    const fs = dayFindings(
      input({
        workdays: new Set(["2026-02-10", "2026-02-11"]),
        kepwiseAbsences: new Map([["2026-02-10", "sick"]]),
        days: [rec({ date: "2026-02-10", code: "X" }), work("2026-02-11", "06:00", "14:00", 30)],
      }),
    );
    expect(fs.filter((f) => f.date === "2026-02-10")).toEqual([]);
  });
});

describe("dayFindings — § 17 MiLoG", () => {
  it("recordedOn = день + 8 → D-LATE Е; + 7 — нет", () => {
    const fs = dayFindings(
      input({
        days: [
          work("2026-02-10", "06:00", "14:00", 30, { recordedOn: "2026-02-18" }),
          work("2026-02-11", "06:00", "14:00", 30, { recordedOn: "2026-02-18" }),
        ],
      }),
    );
    expect(find(fs, "D-LATE")).toEqual([
      expect.objectContaining({ date: "2026-02-10", severity: "E", params: { daysLate: 8 } }),
    ]);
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
