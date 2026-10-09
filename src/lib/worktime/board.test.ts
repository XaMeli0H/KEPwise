import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import type { Finding } from "./checks";
import type { DayRecord } from "./types";
import type { EmployeeRowView, RowMoney, WorktimeMonthView } from "./view";
import {
  FILTER_LABEL_KEY,
  boardColumns,
  visibleBoardColumns,
  employeeDayColumns,
  boardFindings,
  cellView,
  employeeHref,
  exportDeltaMinutes,
  filterCounts,
  filterRows,
  findingsBadge,
  issueCount,
  minimumCents,
  minimumPartial,
  monthHref,
  monthWithoutRecords,
  resolveFilter,
  rowDot,
  statusSay,
  verdictSay,
  verdictHiddenOnBoard,
  visibleFindings,
} from "./board";

const MONEY: RowMoney = {
  minimumCents: 100000,
  absenceMinimumCents: 2000,
  verdict: "none",
  shortfallCents: null,
  basis: "none",
  reason: null,
};

function row(id: string, status: EmployeeRowView["status"], findings: Finding[] = []): EmployeeRowView {
  return {
    employeeId: id,
    name: id,
    code: null,
    employmentType: "full_time",
    days: {},
    workedMinutes: 0,
    absenceMinutes: 0,
    dailyContractMinutes: 480,
    money: MONEY,
    findings,
    virtualDates: [],
    status,
    exportDelta: null,
    trackingReason: null,
    archived: false,
    weeklyHours: 40,
    range: { start: null, end: null },
    grossCents: null,
    paidOn: null,
    note: null,
    addedManually: false,
    kepwiseAbsences: {},
    unconfirmedCount: status === "unconfirmed" ? 1 : 0,
    unconfirmedHidden: 0,
    openSickSince: null,
  };
}

function view(rows: EmployeeRowView[], trackingOff: EmployeeRowView[] = []): WorktimeMonthView {
  return {
    month: "2026-09",
    calendar: [],
    federalStateMissing: false,
    masked: false,
    exportedAt: null,
    changedAfterExport: false,
    changedByRate: false,
    changedMonths: [],
    paidOn: null,
    rows,
    trackingOff,
    unknownTypeCount: 0,
    rate: null,
  };
}

const day = (over: Partial<DayRecord>): DayRecord => ({
  date: "2026-09-01",
  minutes: null,
  code: null,
  absentMinutes: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...over,
});

describe("фильтры", () => {
  const paydate: Finding = { code: "M-PAYDATE", severity: "W", params: { paidOn: "2026-11-05", deadline: "2026-10-30" } };
  const PASS: RowMoney = { ...MONEY, verdict: "pass", basis: "gross" };
  const v = view(
    [
      row("empty", "no_records", [paydate]),
      { ...row("ok", "ok", [{ code: "M-AVG6", severity: "I" }]), money: PASS },
      row("bad", "findings", [{ code: "D-10H", severity: "E", date: "2026-09-03" }]),
      row("tpl", "unconfirmed", [{ code: "D-EMPTY", severity: "W", date: "2026-09-04" }]),
    ],
    [row("off", "no_records")],
  );

  it("resolveFilter: мусор — «все»", () => {
    expect(resolveFilter("findings")).toBe("findings");
    expect(resolveFilter(["unconfirmed", "x"])).toBe("unconfirmed");
    expect(resolveFilter("drop table")).toBe("all");
    expect(resolveFilter(undefined)).toBe("all");
  });

  it("«С замечаниями» = жёлтая или красная точка: и строка без брутто/ставки тоже", () => {
    const noPay = view([row("nopay", "ok"), { ...row("green", "ok"), money: PASS }, row("empty", "no_records")]);
    expect(filterRows(noPay, "findings").map((r) => r.employeeId)).toEqual(["nopay"]);
    expect(filterCounts(noPay).findings).toBe(noPay.rows.filter((r) => rowDot(r) === "red" || rowDot(r) === "yellow").length);
  });

  it("без часов, с замечаниями (без «нет записей» и без одних сведений), шаблон, учёт не ведётся", () => {
    expect(filterRows(v, "all").map((r) => r.employeeId)).toEqual(["empty", "ok", "bad", "tpl"]);
    expect(filterRows(v, "no_hours").map((r) => r.employeeId)).toEqual(["empty"]);
    expect(filterRows(v, "findings").map((r) => r.employeeId)).toEqual(["bad", "tpl"]);
    expect(filterRows(v, "unconfirmed").map((r) => r.employeeId)).toEqual(["tpl"]);
    expect(filterRows(v, "tracking_off").map((r) => r.employeeId)).toEqual(["off"]);
    expect(filterCounts(v)).toEqual({ all: 4, no_hours: 1, findings: 2, unconfirmed: 1, tracking_off: 1 });
  });

  it("у «нет записей» замечаний не показываем", () => {
    expect(visibleFindings(v.rows[0])).toEqual([]);
  });

  it("месяц без записей — только когда люди есть и у всех пусто", () => {
    expect(monthWithoutRecords(v)).toBe(false);
    expect(monthWithoutRecords(view([row("a", "no_records"), row("b", "no_records")]))).toBe(true);
    expect(monthWithoutRecords(view([]))).toBe(false);
  });
});

describe("подписи фильтров", () => {
  it("каждый ключ есть в словаре", async () => {
    const { messages } = await import("@/lib/i18n/messages");
    for (const key of Object.values(FILTER_LABEL_KEY)) expect(messages.de, key).toHaveProperty(key);
  });
});

describe("адреса", () => {
  it("месяц и фильтр; сотрудник с якорем дня", () => {
    expect(monthHref("2026-09")).toBe("/worktime?month=2026-09");
    expect(monthHref("2026-09", "findings")).toBe("/worktime?month=2026-09&f=findings");
    expect(employeeHref("abc", "2026-09")).toBe("/worktime/abc?month=2026-09");
    expect(employeeHref("abc", "2026-09", "2026-09-14")).toBe("/worktime/abc?month=2026-09#d-2026-09-14");
  });
});

describe("boardColumns", () => {
  it("все дни месяца: выходные — off, праздник — holiday", () => {
    const cols = boardColumns("2026-10", monthCalendar("2026-10", "mon_fri", "BE"));
    expect(cols).toHaveLength(31);
    expect(cols.find((c) => c.day === "2026-10-03")?.kind).toBe("off"); // суббота (и праздник)
    expect(cols.find((c) => c.day === "2026-10-04")?.kind).toBe("off"); // воскресенье
    expect(cols.find((c) => c.day === "2026-10-05")?.kind).toBe("work");
  });
  it("праздник в будни — holiday; 24.12 — рабочий (решение 6)", () => {
    const cols = boardColumns("2026-12", monthCalendar("2026-12", "mon_fri", "BE"));
    expect(cols.find((c) => c.day === "2026-12-25")?.kind).toBe("holiday");
    expect(cols.find((c) => c.day === "2026-12-24")?.kind).toBe("work");
  });
});

describe("visibleBoardColumns — доска без выходных и праздников (09.10)", () => {
  const cols = boardColumns("2026-10", monthCalendar("2026-10", "mon_fri", "BE"));
  it("без отработанных часов — только рабочие дни (Пн–Пт, без 03.10)", () => {
    const visible = visibleBoardColumns(cols, [{ days: {} }]);
    expect(visible.every((c) => c.kind === "work")).toBe(true);
    expect(visible.map((c) => c.day)).not.toContain("2026-10-04"); // воскресенье
    expect(visible.map((c) => c.day)).not.toContain("2026-10-03"); // суббота и Tag der Deutschen Einheit
    expect(visible).toHaveLength(22);
  });
  it("выходной с отработанными часами остаётся; пометка «WE» без часов — нет", () => {
    const visible = visibleBoardColumns(cols, [
      { days: { "2026-10-04": day({ minutes: 360 }) } },
      { days: { "2026-10-11": day({ code: "WE" }) } },
    ]);
    expect(visible.map((c) => c.day)).toContain("2026-10-04");
    expect(visible.map((c) => c.day)).not.toContain("2026-10-11");
  });
  it("Пн–Сб у фирмы — суббота остаётся рабочей колонкой", () => {
    const sat = boardColumns("2026-10", monthCalendar("2026-10", "mon_sat", "BE"));
    expect(visibleBoardColumns(sat, [{ days: {} }]).map((c) => c.day)).toContain("2026-10-10");
  });
});

describe("employeeDayColumns — страница сотрудника (09.10)", () => {
  const cols = boardColumns("2026-10", monthCalendar("2026-10", "mon_fri", "BE"));
  it("по умолчанию без выходных; кнопка называет, сколько скрыто", () => {
    const { visible, hiddenOff } = employeeDayColumns(cols, { days: {} }, new Set(), false);
    expect(visible).toHaveLength(22);
    expect(hiddenOff).toBe(9);
  });
  it("день с часами или с замечанием остаётся; «показать» — все 31", () => {
    const row = { days: { "2026-10-04": day({ minutes: 300 }) } };
    const { visible, hiddenOff } = employeeDayColumns(cols, row, new Set(["2026-10-11"]), false);
    expect(visible.map((c) => c.day)).toEqual(expect.arrayContaining(["2026-10-04", "2026-10-11"]));
    expect(hiddenOff).toBe(7);
    expect(employeeDayColumns(cols, row, new Set(), true)).toMatchObject({ hiddenOff: 0 });
    expect(employeeDayColumns(cols, row, new Set(), true).visible).toHaveLength(31);
  });
  it("Пн–Сб — субботы на виду, скрыты только воскресенья", () => {
    const sat = boardColumns("2026-10", monthCalendar("2026-10", "mon_sat", "BE"));
    const { visible } = employeeDayColumns(sat, { days: {} }, new Set(), false);
    expect(visible.map((c) => c.day)).toContain("2026-10-10");
    expect(visible.map((c) => c.day)).not.toContain("2026-10-11");
  });
});

describe("cellView", () => {
  it("часы, код, маска «·», шаблон и правка", () => {
    expect(cellView(undefined)).toBeNull();
    expect(cellView(day({ minutes: 450 }))?.text).toBe("7:30");
    expect(cellView(day({ code: "U" }))).toMatchObject({ text: "U", code: null });
    expect(cellView(day({ code: "SA", minutes: 240 }))).toMatchObject({ text: "4:00", code: "SA" });
    expect(cellView(day({ code: "X" }))).toMatchObject({ text: "·", masked: true });
    expect(cellView(day({ minutes: 480, confirmed: false, source: "template" }))?.unconfirmed).toBe(true);
    expect(cellView(day({ minutes: 480, edited: true }))?.edited).toBe(true);
  });
});

describe("verdictSay", () => {
  it("маска раньше всего", () => {
    expect(verdictSay({ ...MONEY, reason: "masked" }, "de").key).toBe("wtVerdictMasked");
  });
  it("нет вердикта — словами, почему", () => {
    expect(verdictSay({ ...MONEY, reason: "no_contract_hours" }, "de").key).toBe("wtVerdictNoContractHours");
    expect(verdictSay({ ...MONEY, reason: "absence_hours_missing" }, "de").key).toBe("wtVerdictAbsenceHoursMissing");
    expect(verdictSay({ ...MONEY, minimumCents: null, reason: "no_rate" }, "de").key).toBe("wtVerdictNoRate");
    expect(verdictSay(MONEY, "de").key).toBe("wtVerdictNoPay");
  });
  it("провал с суммой, честная почасовая формулировка", () => {
    const fail = verdictSay({ ...MONEY, verdict: "fail", shortfallCents: 4250, basis: "gross", reason: "no_contract_hours" }, "de");
    expect(fail.key).toBe("wtVerdictFail");
    expect(fail.tone).toBe("bad");
    expect(String(fail.params?.amount)).toMatch(/^42,50\s€$/);
    expect(verdictSay({ ...MONEY, verdict: "rate_ok_hours_unknown", basis: "hourly" }, "de").key).toBe("wtVerdictRateOk");
    expect(verdictSay({ ...MONEY, verdict: "rate_low", basis: "hourly" }, "de").key).toBe("wtVerdictRateLow");
    expect(verdictSay({ ...MONEY, verdict: "pass", basis: "monthly" }, "de").tone).toBe("ok");
  });
});

describe("verdictHiddenOnBoard", () => {
  it("прячем только «не внесены ставка, оклад или брутто»", () => {
    expect(verdictHiddenOnBoard(MONEY)).toBe(true);
    expect(verdictHiddenOnBoard({ ...MONEY, reason: "no_contract_hours" })).toBe(false);
    expect(verdictHiddenOnBoard({ ...MONEY, reason: "absence_hours_missing" })).toBe(false);
    expect(verdictHiddenOnBoard({ ...MONEY, reason: "no_rate" })).toBe(false);
    expect(verdictHiddenOnBoard({ ...MONEY, reason: "masked" })).toBe(false);
    expect(verdictHiddenOnBoard({ ...MONEY, verdict: "pass", basis: "monthly" })).toBe(false);
  });
});

describe("minimumCents и statusSay", () => {
  it("минимум = работа + отсутствие; маска и без ставки — null", () => {
    expect(minimumCents(MONEY)).toBe(102000);
    expect(minimumCents({ ...MONEY, absenceMinimumCents: null })).toBe(100000);
    expect(minimumCents({ ...MONEY, reason: "masked" })).toBeNull();
    expect(minimumCents({ ...MONEY, minimumCents: null })).toBeNull();
  });
  it("минимум неполный, когда часов отсутствия не посчитать (но не у маски)", () => {
    expect(minimumPartial(row("a", "ok"))).toBe(false);
    expect(minimumPartial({ ...row("a", "ok"), absenceMinutes: null, money: { ...MONEY, absenceMinimumCents: null, reason: "no_contract_hours" } })).toBe(true);
    expect(minimumPartial({ ...row("a", "ok"), absenceMinutes: null, money: { ...MONEY, reason: "masked" } })).toBe(false);
  });
  it("статус списка на телефоне — цвет точки и короткая причина", () => {
    const pass: RowMoney = { ...MONEY, verdict: "pass", basis: "gross" };
    const E: Finding = { code: "D-10H", severity: "E" };
    const W: Finding = { code: "D-WE", severity: "W" };
    const I: Finding = { code: "M-AVG6", severity: "I" };
    expect(statusSay(row("a", "no_records"))).toEqual({ key: "wtStatusNoRecords", tone: "muted" });
    expect(statusSay({ ...row("a", "ok", [I]), money: pass })).toEqual({ key: "wtStatusOk", tone: "ok" });
    expect(statusSay({ ...row("a", "unconfirmed"), money: pass })).toEqual({ key: "wtUnconfirmed", tone: "warn" });
    // Нарушение «E» — красным; счётчик «И» не считает.
    expect(statusSay({ ...row("a", "findings", [E, W, I]), money: pass })).toEqual({ key: "wtDotBad", tone: "bad" });
    expect(statusSay({ ...row("a", "findings", [W, I]), money: pass })).toEqual({ key: "wtStatusFindings", params: { n: 1 }, tone: "warn" });
    // Недоплата — красным с суммой, ставка ниже минималки — красным.
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, verdict: "fail", shortfallCents: 1250 } }, "de")).toMatchObject({
      key: "wtVerdictFail",
      tone: "bad",
    });
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, verdict: "rate_low", basis: "hourly" } }).key).toBe("wtVerdictRateLow");
    // Жёлтая из денег: нет ставки/брутто, нет часов по договору, нет минималки, нужно брутто.
    expect(statusSay(row("a", "ok"))).toEqual({ key: "wtStatusNoPay", tone: "warn" });
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, reason: "no_contract_hours" } }).key).toBe("wtStatusNoContractHours");
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, reason: "absence_hours_missing" } }).key).toBe("wtStatusAbsenceHours");
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, reason: "no_rate" } }).key).toBe("wtVerdictNoRate");
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, verdict: "rate_ok_hours_unknown", basis: "hourly" } }).key).toBe(
      "wtStatusNeedsGross",
    );
    // Маска провайдера: без точки — нейтральное «скрыто для поддержки», а не «в порядке».
    expect(statusSay({ ...row("a", "ok"), money: { ...MONEY, reason: "masked" } })).toEqual({ key: "wtVerdictMasked", tone: "muted" });
  });

  it("цвет статуса на телефоне всегда совпадает с точкой на ПК", () => {
    const tones = { red: "bad", yellow: "warn", green: "ok" } as const;
    const moneys: Partial<RowMoney>[] = [
      {},
      { verdict: "pass", basis: "gross" },
      { verdict: "fail", shortfallCents: 100 },
      { verdict: "rate_low", basis: "hourly" },
      { verdict: "rate_ok_hours_unknown", basis: "hourly" },
      { reason: "no_contract_hours" },
      { reason: "masked" },
    ];
    const findings: Finding[][] = [[], [{ code: "M-AVG6", severity: "I" }], [{ code: "D-WE", severity: "W" }], [{ code: "D-10H", severity: "E" }]];
    for (const status of ["no_records", "ok", "findings", "unconfirmed"] as const) {
      for (const m of moneys) {
        for (const f of findings) {
          const r = { ...row("a", status, f), money: { ...MONEY, ...m } };
          const dot = rowDot(r);
          expect(statusSay(r).tone).toBe(dot ? tones[dot] : "muted");
        }
      }
    }
  });

  it("issueCount: без сведений «И» и без M-MILO", () => {
    const r = row("a", "findings", [
      { code: "M-AVG6", severity: "I" },
      { code: "D-WE", severity: "W" },
      { code: "M-MILO", severity: "E" },
    ]);
    expect(issueCount(r)).toBe(1);
  });
});

describe("exportDeltaMinutes", () => {
  const fp = (worked: number, absence: number | null, paid: number | null) => ({ worked, absence, paid });
  it("«к оплате», когда оно есть в обоих отпечатках", () => {
    expect(exportDeltaMinutes({ before: fp(360, 8640, 9000), after: fp(360, 9600, 9960) }, false)).toEqual({
      before: 9000,
      after: 9960,
      key: "wtExportDeltaPaid",
    });
  });
  it("нет «к оплате» с одной стороны — отработанное", () => {
    expect(exportDeltaMinutes({ before: fp(480, null, null), after: fp(960, 0, 960) }, false)).toEqual({
      before: 480,
      after: 960,
      key: "wtExportDeltaWorked",
    });
  });
  it("провайдер (маска) — только отработанное", () => {
    expect(exportDeltaMinutes({ before: fp(480, 0, 480), after: fp(960, 0, 960) }, true)).toEqual({
      before: 480,
      after: 960,
      key: "wtExportDeltaWorked",
    });
  });
});

describe("брутто — необязательно (§ 3.9)", () => {
  it("пустое брутто не меняет статус и счётчики фильтров", () => {
    const withGross = view([{ ...row("a", "ok"), grossCents: 250000 }, row("b", "no_records")]);
    const without = view([row("a", "ok"), row("b", "no_records")]);
    expect(filterCounts(without)).toEqual(filterCounts(withGross));
    expect(statusSay(without.rows[0])).toEqual(statusSay(withGross.rows[0]));
  });
});

describe("клетка вердикта: замечания строки и счётчик", () => {
  const milo: Finding = { code: "M-MILO", severity: "E", params: { basis: "monthly", shortfallCents: 500, wageCents: 1282 } };
  it("boardFindings: без M-MILO (его говорит вердикт) и пусто у «нет записей»", () => {
    const r = row("a", "findings", [milo, { code: "D-WE", severity: "W", date: "2026-09-06" }]);
    expect(boardFindings(r).map((f) => f.code)).toEqual(["D-WE"]);
    expect(boardFindings(row("a", "no_records", [{ code: "M-PAYDATE", severity: "W" }]))).toEqual([]);
  });
  it("findingsBadge: число всех замечаний, цвет — по самому тяжёлому", () => {
    expect(findingsBadge([])).toBeNull();
    expect(findingsBadge([{ code: "M-AVG6", severity: "I" }])).toEqual({ n: 1, tone: "muted" });
    expect(findingsBadge([{ code: "M-AVG6", severity: "I" }, { code: "D-WE", severity: "W" }])).toEqual({ n: 2, tone: "warn" });
    expect(
      findingsBadge([{ code: "D-WE", severity: "W" }, { code: "D-10H", severity: "E" }, { code: "M-AVG6", severity: "I" }]),
    ).toEqual({ n: 3, tone: "bad" });
  });
});

describe("rowDot: точка в колонке «Статус»", () => {
  const E: Finding = { code: "D-10H", severity: "E", date: "2026-09-03" };
  const W: Finding = { code: "D-WE", severity: "W", date: "2026-09-06" };
  const I: Finding = { code: "M-AVG6", severity: "I" };
  const withMoney = (r: EmployeeRowView, money: Partial<RowMoney>): EmployeeRowView => ({ ...r, money: { ...MONEY, ...money } });
  const pass = { verdict: "pass" as const, basis: "gross" as const };

  it("«нет записей» — пусто, даже с замечаниями", () => {
    expect(rowDot(row("a", "no_records", [W]))).toBeNull();
  });
  it("зелёная: минималка соблюдена, нет E/W (сведения «И» не мешают)", () => {
    expect(rowDot(withMoney(row("a", "ok", [I]), pass))).toBe("green");
  });
  it("красная: недоплата, низкая ставка или нарушение «E»", () => {
    expect(rowDot(withMoney(row("a", "findings"), { verdict: "fail", shortfallCents: 500 }))).toBe("red");
    expect(rowDot(withMoney(row("a", "findings"), { verdict: "rate_low", basis: "hourly" }))).toBe("red");
    expect(rowDot(withMoney(row("a", "findings", [E]), pass))).toBe("red");
    expect(rowDot(withMoney(row("a", "unconfirmed", [E, W]), pass))).toBe("red");
  });
  it("жёлтая: предупреждение «W» или шаблон не подтверждён — даже при соблюдённой минималке", () => {
    expect(rowDot(withMoney(row("a", "findings", [W]), pass))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "unconfirmed"), pass))).toBe("yellow");
  });
  it("жёлтая: вердикта нет по исправимой причине", () => {
    expect(rowDot(withMoney(row("a", "ok"), { reason: "no_rate" }))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "ok"), { reason: "no_contract_hours" }))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "ok"), { reason: "absence_hours_missing" }))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "ok"), { verdict: "rate_ok_hours_unknown", basis: "hourly" }))).toBe("yellow");
  });
  it("жёлтая: записи есть, но не внесены ставка, оклад или брутто (решение владельца 08.10)", () => {
    const r = row("a", "ok");
    expect(verdictHiddenOnBoard(r.money)).toBe(true);
    expect(rowDot(r)).toBe("yellow");
  });
  it("маска провайдера: только замечания и подтверждение, зелёной из денег не бывает", () => {
    const masked = { reason: "masked" as const, verdict: "pass" as const };
    expect(rowDot(withMoney(row("a", "ok"), masked))).toBeNull();
    expect(rowDot(withMoney(row("a", "ok", [I]), masked))).toBeNull();
    expect(rowDot(withMoney(row("a", "findings", [W]), masked))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "unconfirmed"), masked))).toBe("yellow");
    expect(rowDot(withMoney(row("a", "findings", [E]), masked))).toBe("red");
    expect(rowDot(withMoney(row("a", "ok"), { reason: "masked", verdict: "fail" }))).toBeNull();
  });
});
