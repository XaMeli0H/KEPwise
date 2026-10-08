import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import type { FindingCode } from "./checks";
import type { WageRate } from "./rates";
import { rowDot } from "./board";
import {
  buildEmployeeView,
  buildMonthView,
  employeeNav,
  exportSnapshot,
  rowFingerprint,
  templateBlockedDates,
  type MonthPayload, type PayloadDay, type PayloadEmployee } from "./view";

// Фикстура: февраль 2026, Берлин, пн–пт. 01.02.2026 — воскресенье.
const MONTH = "2026-02";
const calendar = monthCalendar(MONTH, "mon_fri", "BE");
const rates: WageRate[] = [
  { id: "r25", validFrom: "2025-01-01", wageCents: 1282, minijobLimitCents: 55600, voidedAt: null },
  { id: "r26", validFrom: "2026-01-01", wageCents: 1390, minijobLimitCents: 60300, voidedAt: null },
];

const BARE = "00000000-0000-4000-8000-000000000001";
const MINI = "00000000-0000-4000-8000-000000000002";
const OFF = "00000000-0000-4000-8000-000000000003";

const emp = (p: Partial<PayloadEmployee> & { id: string }): PayloadEmployee => ({
  full_name: "X",
  employee_code: null,
  employment_type: "full_time",
  weekly_hours: 40,
  start: "2025-01-01",
  end: null,
  tracking: true,
  tracking_reason: null,
  archived_at: null,
  added_manually: false,
  ...p,
});

const day = (p: Partial<PayloadDay> & { employee_id: string; work_date: string }): PayloadDay => ({
  minutes: null,
  code: null,
  absent_minutes: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

/** Рабочий день: 8 ч = 480 мин. */
const work = (employee_id: string, work_date: string, p: Partial<PayloadDay> = {}) =>
  day({ employee_id, work_date, minutes: 480, ...p });

const payload = (p: Partial<MonthPayload> = {}): MonthPayload => ({
  month: MONTH,
  masked: false,
  exported_at: null,
  paid_on: null,
  export_snapshot: null,
  changed_after_export: false,
  changed_by_rate: false,
  changed_employee_ids: [],
  changed_months: [],
  employees: [
    emp({ id: BARE, full_name: "Bernd Bare", employment_type: "unknown" }),
    emp({ id: MINI, full_name: "Maria Mini", employment_type: "mini_job", weekly_hours: 10, employee_code: "M1" }),
    emp({ id: OFF, full_name: "Tom Off", tracking: false, tracking_reason: "Geschäftsführer" }),
  ],
  days: [work(MINI, "2026-02-02"), work(MINI, "2026-02-03")],
  employee_months: [],
  absences: [],
  history: [],
  pay_terms: [],
  ...p,
});

/** «Сегодня» после февраля 2026: месяц целиком прошёл. */
const PAST = "2026-03-15";

const view = (p: Partial<MonthPayload> = {}) => buildMonthView(payload(p), rates, calendar, "BE", "mon_fri", PAST);
const row = (v: ReturnType<typeof view>, id: string) => {
  const r = [...v.rows, ...v.trackingOff].find((x) => x.employeeId === id);
  if (!r) throw new Error(`no row ${id}`);
  return r;
};
const codes = (v: ReturnType<typeof view>, id: string): FindingCode[] => row(v, id).findings.map((f) => f.code);

describe("buildMonthView: состав и статус", () => {
  it("голый сотрудник — no_records, без замечаний D-EMPTY", () => {
    const v = view();
    const r = row(v, BARE);
    expect(r.status).toBe("no_records");
    expect(r.workedMinutes).toBe(0);
    expect(r.findings.some((f) => f.code === "D-EMPTY")).toBe(false);
  });
  it("tracking=false уходит в trackingOff с причиной", () => {
    const v = view();
    expect(v.rows.map((r) => r.employeeId)).toEqual([BARE, MINI]);
    expect(v.trackingOff.map((r) => r.employeeId)).toEqual([OFF]);
    expect(v.trackingOff[0].trackingReason).toBe("Geschäftsführer");
  });
  it("unknownTypeCount считает только таблицу", () => {
    expect(view().unknownTypeCount).toBe(1);
  });
  it("день confirmed=false → unconfirmed (сильнее замечаний)", () => {
    const v = view({ days: [work(MINI, "2026-02-02", { confirmed: false, source: "template" })] });
    expect(row(v, MINI).status).toBe("unconfirmed");
  });
  it("часы дней суммируются, день — минуты и код", () => {
    const v = view();
    const r = row(v, MINI);
    expect(r.workedMinutes).toBe(960);
    expect(r.days["2026-02-02"]).toMatchObject({ minutes: 480, code: null, source: "manual" });
    expect(r.name).toBe("Maria Mini");
    expect(r.code).toBe("M1");
    expect(r.employmentType).toBe("mini_job");
  });
  it("заполненный месяц без E/W → ok", () => {
    const days = calendar.map((c) => work(MINI, c.day));
    const v = view({ days, employees: [emp({ id: MINI, full_name: "Maria Mini" })] });
    expect(row(v, MINI).findings.filter((f) => f.severity !== "I")).toEqual([]);
    expect(row(v, MINI).status).toBe("ok");
  });
  it("заполненный не полностью месяц → findings (D-EMPTY)", () => {
    const v = view();
    expect(codes(v, MINI)).toContain("D-EMPTY");
    expect(row(v, MINI).status).toBe("findings");
  });
  it("шапка: месяц, ставка, календарь, земля", () => {
    const v = view({ paid_on: "2026-03-10", changed_months: ["2026-01-01"] });
    expect(v.month).toBe(MONTH);
    expect(v.rate?.id).toBe("r26");
    expect(v.calendar).toBe(calendar);
    expect(v.federalStateMissing).toBe(false);
    expect(v.paidOn).toBe("2026-03-10");
    expect(v.changedMonths).toEqual(["2026-01"]);
    expect(buildMonthView(payload(), rates, calendar, null, "mon_fri", PAST).federalStateMissing).toBe(true);
  });
});

describe("buildMonthView: выгрузка", () => {
  const fp = (worked: number, absence: number | null, paid: number | null) => ({ worked, absence, paid });
  it("exportDelta: отпечаток выгрузки против текущего", () => {
    const v = view({
      exported_at: "2026-03-02T10:00:00+00:00",
      changed_after_export: true,
      export_snapshot: { [MINI]: fp(480, 0, 480), [BARE]: fp(0, 0, 0) },
      changed_employee_ids: [MINI],
    });
    expect(v.exportedAt).toBe("2026-03-02T10:00:00+00:00");
    expect(v.changedAfterExport).toBe(true);
    expect(row(v, MINI).exportDelta).toEqual({ before: fp(480, 0, 480), after: fp(960, 0, 960) });
    expect(row(v, BARE).exportDelta).toBeNull();
  });
  it("rowFingerprint: к оплате = отработано + отсутствие, null при «не посчитать»", () => {
    const r = row(view(), MINI);
    expect(rowFingerprint(r)).toEqual(fp(960, 0, 960));
    expect(rowFingerprint({ ...r, absenceMinutes: null })).toEqual(fp(960, null, null));
  });
  it("после переезда: exported_at null, но отпечаток из другой локации", () => {
    const v = view({ exported_at: null, changed_after_export: true, export_snapshot: { [MINI]: fp(900, 0, 900) }, changed_employee_ids: [MINI] });
    expect(v.exportedAt).toBeNull();
    expect(v.changedAfterExport).toBe(true);
    expect(row(v, MINI).exportDelta).toEqual({ before: fp(900, 0, 900), after: fp(960, 0, 960) });
  });
  it("сотрудника не было в выгрузке → before нули", () => {
    const v = view({ exported_at: "2026-03-02T10:00:00Z", changed_after_export: true, export_snapshot: {}, changed_employee_ids: [MINI] });
    expect(row(v, MINI).exportDelta).toEqual({ before: fp(0, 0, 0), after: fp(960, 0, 960) });
  });
  it("отпечаток совпадает → без строки разницы, плашка месяца по базе остаётся", () => {
    const v = view({
      exported_at: "2026-03-02T10:00:00Z",
      changed_after_export: true,
      export_snapshot: { [MINI]: fp(960, 0, 960), [BARE]: fp(0, 0, 0) },
      changed_employee_ids: [MINI],
    });
    expect(row(v, MINI).exportDelta).toBeNull();
    expect(v.changedAfterExport).toBe(true);
  });
  it("к оплате 9000 в выгрузке, сейчас 9960 (отпуск исправили в KEPwise) → exportDelta и плашка", () => {
    // Октябрь 2026: отпуск 01–28.10 = 20 будней × 480 + 29.10 6 ч = 9960.
    const OCT = "2026-10";
    const p = payload({
      month: OCT,
      exported_at: "2026-11-02T10:00:00Z",
      changed_after_export: false,
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [work(MINI, "2026-10-29", { minutes: 360 })],
      absences: [{ employee_id: MINI, starts_on: "2026-10-01", ends_on: "2026-10-28", kind: "vacation" }],
      export_snapshot: { [MINI]: fp(360, 8640, 9000) },
    });
    const v = buildMonthView(p, rates, monthCalendar(OCT, "mon_fri", "BE"), "BE", "mon_fri", "2026-11-15");
    expect(row(v, MINI).exportDelta).toEqual({ before: fp(360, 8640, 9000), after: fp(360, 9600, 9960) });
    expect(v.changedAfterExport).toBe(true);
  });
  it("без paid у обоих сравнивается отработанное", () => {
    // Нет часов по договору, а отпуск есть → отсутствие и «к оплате» не посчитать.
    const v = view({
      export_snapshot: { [MINI]: fp(960, null, null) },
      employees: [emp({ id: MINI, weekly_hours: null })],
      days: [work(MINI, "2026-02-02"), work(MINI, "2026-02-03"), day({ employee_id: MINI, work_date: "2026-02-04", code: "U" })],
    });
    expect(rowFingerprint(row(v, MINI))).toEqual(fp(960, null, null));
    expect(row(v, MINI).exportDelta).toBeNull();
    expect(v.changedAfterExport).toBe(false);
  });
  it("маска: в отпечатке только worked — сравнивается только он", () => {
    const v = view({ masked: true, pay_terms: null, export_snapshot: { [MINI]: { worked: 960 }, [BARE]: { worked: 0 } } });
    expect(row(v, MINI).exportDelta).toBeNull();
    expect(v.changedAfterExport).toBe(false);
    const v2 = view({ masked: true, pay_terms: null, export_snapshot: { [MINI]: { worked: 480 } } });
    expect(row(v2, MINI).exportDelta?.before.worked).toBe(480);
    expect(row(v2, MINI).exportDelta?.after.worked).toBe(960);
    expect(v2.changedAfterExport).toBe(true);
  });
  it("ставка минималки после выгрузки → changedByRate", () => {
    expect(view({ changed_by_rate: true, changed_after_export: true }).changedByRate).toBe(true);
    expect(view().changedByRate).toBe(false);
  });
  it("архивный сотрудник → archived", () => {
    const v = buildMonthView(
      payload({ employees: [emp({ id: MINI, archived_at: "2026-03-20T10:00:00Z" }), emp({ id: BARE })] }),
      rates,
      calendar,
      "HE",
      "mon_fri",
      PAST,
    );
    expect(row(v, MINI).archived).toBe(true);
    expect(row(v, BARE).archived).toBe(false);
  });
});

describe("buildMonthView: маска провайдера", () => {
  it("X: деньги без вердикта, без D-ABS", () => {
    const v = view({
      masked: true,
      pay_terms: null,
      days: [work(MINI, "2026-02-02"), day({ employee_id: MINI, work_date: "2026-02-03", code: "X" })],
      employee_months: [{ employee_id: MINI, month: "2026-02-01", gross_cents: null, paid_on: null, note: null, added_manually: false }],
    });
    expect(v.masked).toBe(true);
    const r = row(v, MINI);
    expect(r.money.verdict).toBe("none");
    // Не «нет часов по договору»: у провайдера скрыто, и это говорится словами.
    expect(r.money.reason).toBe("masked");
    expect(r.findings.filter((f) => f.code === "D-ABS" && f.date === "2026-02-03")).toEqual([]);
    expect(r.days["2026-02-03"].code).toBe("X");
    expect(r.absenceMinutes).toBeNull();
  });
});

describe("buildMonthView: деньги и месячные проверки", () => {
  it("paid_on фирмы 02.04 для февраля → M-PAYDATE (предел 31.03)", () => {
    const v = view({ paid_on: "2026-04-02" });
    const f = row(v, MINI).findings.find((x) => x.code === "M-PAYDATE");
    expect(f).toMatchObject({ severity: "W", params: { paidOn: "2026-04-02", deadline: "2026-03-31" } });
  });
  it("paid_on сотрудника сильнее даты фирмы", () => {
    const v = view({
      paid_on: "2026-04-02",
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", gross_cents: null, paid_on: "2026-03-15", note: null, added_manually: false },
      ],
    });
    expect(codes(v, MINI)).not.toContain("M-PAYDATE");
    expect(codes(v, BARE)).toContain("M-PAYDATE");
  });
  it("минджобер выше границы → M-MINIJOB по брутто", () => {
    const v = view({
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", gross_cents: 70000, paid_on: null, note: null, added_manually: false },
      ],
    });
    expect(row(v, MINI).findings.find((f) => f.code === "M-MINIJOB")).toMatchObject({ params: { earningsCents: 70000, limitCents: 60300 } });
  });
  it("минджобер с окладом выше границы → M-MINIJOB по окладу, не по часам", () => {
    const v = view({
      pay_terms: [
        { id: "t1", employee_id: MINI, valid_from: "2026-01-01", kind: "monthly", amount_cents: 65000, created_at: "2026-01-01T00:00:00Z", voided_at: null, void_reason: null },
      ],
    });
    expect(row(v, MINI).findings.find((f) => f.code === "M-MINIJOB")).toMatchObject({ params: { earningsCents: 65000 } });
  });
  it("минджобер с почасовой ставкой: часы × своя ставка", () => {
    // 960 мин × 40,00 € = 640,00 € > 603 €
    const v = view({
      pay_terms: [
        { id: "t1", employee_id: MINI, valid_from: "2026-01-01", kind: "hourly", amount_cents: 4000, created_at: "2026-01-01T00:00:00Z", voided_at: null, void_reason: null },
      ],
    });
    expect(row(v, MINI).findings.find((f) => f.code === "M-MINIJOB")).toMatchObject({ params: { earningsCents: 64000 } });
  });
  it("без маски причина денег остаётся своей", () => {
    expect(row(view(), MINI).money.reason).toBeNull();
  });
  it("оклад ниже минималки → M-MILO (E) с недостачей", () => {
    const v = view({
      pay_terms: [
        { id: "t1", employee_id: MINI, valid_from: "2026-01-01", kind: "monthly", amount_cents: 10000, created_at: "2026-01-01T00:00:00Z", voided_at: null, void_reason: null },
      ],
    });
    const r = row(v, MINI);
    expect(r.money.verdict).toBe("fail");
    // 960 мин × 13,90 = 222,40 €; оплачено 100 € → не хватает 122,40 €
    expect(r.findings.find((f) => f.code === "M-MILO")).toEqual({
      code: "M-MILO",
      severity: "E",
      params: { basis: "monthly", shortfallCents: 12240, wageCents: 1390 },
    });
  });
  it("ставка ниже минималки → M-MILO", () => {
    const v = view({
      pay_terms: [
        { id: "t1", employee_id: MINI, valid_from: "2026-01-01", kind: "hourly", amount_cents: 1200, created_at: "2026-01-01T00:00:00Z", voided_at: null, void_reason: null },
      ],
    });
    expect(row(v, MINI).money.verdict).toBe("rate_low");
    // Та же форма params, что у fail: недостачи без брутто не посчитать — null.
    expect(row(v, MINI).findings.find((f) => f.code === "M-MILO")).toEqual({
      code: "M-MILO",
      severity: "E",
      params: { basis: "hourly", shortfallCents: null, rateCents: 1200, wageCents: 1390 },
    });
  });
  it("нет часов по договору при оплачиваемом отсутствии: reason no_contract_hours", () => {
    const v = view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", weekly_hours: null })],
      days: [work(MINI, "2026-02-02"), day({ employee_id: MINI, work_date: "2026-02-03", code: "U" })],
      absences: [{ employee_id: MINI, starts_on: "2026-02-03", ends_on: "2026-02-03", kind: "vacation" }],
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", gross_cents: 500000, paid_on: null, note: null, added_manually: false },
      ],
    });
    const r = row(v, MINI);
    expect(r.absenceMinutes).toBeNull();
    expect(r.money.verdict).toBe("none");
    expect(r.money.reason).toBe("no_contract_hours");
  });
  it("SU без часов отсутствия при часах по договору: reason absence_hours_missing, не no_contract_hours", () => {
    const v = view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", weekly_hours: 40 })],
      days: [work(MINI, "2026-02-02"), day({ employee_id: MINI, work_date: "2026-02-03", code: "SU", minutes: 240 })],
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", gross_cents: 500000, paid_on: null, note: null, added_manually: false },
      ],
    });
    const r = row(v, MINI);
    expect(r.absenceMinutes).toBeNull();
    expect(r.money.reason).toBe("absence_hours_missing");
    // Без часов по договору у полного дня отсутствия — по-прежнему договор.
    const v2 = view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", weekly_hours: null })],
      days: [day({ employee_id: MINI, work_date: "2026-02-02", code: "U" }), day({ employee_id: MINI, work_date: "2026-02-03", code: "SU" })],
    });
    expect(row(v2, MINI).money.reason).toBe("no_contract_hours");
  });
  it("часы отсутствия по договору: U = недельные ÷ 5", () => {
    const v = view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", weekly_hours: 40 })],
      days: [work(MINI, "2026-02-02"), day({ employee_id: MINI, work_date: "2026-02-03", code: "U" })],
      absences: [{ employee_id: MINI, starts_on: "2026-02-03", ends_on: "2026-02-03", kind: "vacation" }],
    });
    expect(row(v, MINI).absenceMinutes).toBe(480);
    expect(codes(v, MINI)).not.toContain("D-ABS");
  });
  it("U без отпуска в KEPwise → D-ABS; больничный без конца — только день начала", () => {
    const v = view({
      days: [day({ employee_id: MINI, work_date: "2026-02-03", code: "U" }), work(MINI, "2026-02-20"), work(MINI, "2026-02-23")],
      absences: [{ employee_id: MINI, starts_on: "2026-02-20", ends_on: null, kind: "sick" }],
    });
    const abs = row(v, MINI).findings.filter((f) => f.code === "D-ABS");
    expect(abs.map((f) => f.date)).toEqual(["2026-02-03", "2026-02-20"]);
    expect(row(v, MINI).kepwiseAbsences).toEqual({ "2026-02-20": "sick" });
  });
  it("M-AVG6: история с Werktage без нейтральных дней", () => {
    // Январь 2026 BE: 31 день − 4 воскресенья − 1.1 = 26 Werktage; 10 из них отпуск → 16.
    // 16 × 9 ч = 8640 мин → среднее 9 ч > 8 ч, месяцев 1 → W.
    const absence_dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15", "2026-01-16"];
    const v = view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", start: "2025-01-01" })],
      days: [],
      history: [{ employee_id: MINI, month: "2026-01-01", worked_minutes: 8640, record_count: 16, absence_dates }],
    });
    expect(row(v, MINI).findings.find((f) => f.code === "M-AVG6")).toMatchObject({ severity: "I", params: { months: 1, avgMinutes: 540 } });
  });
  describe("M-AVG6 в идущем месяце (октябрь 2026 BE, сегодня 07.10)", () => {
    const OCT = "2026-10";
    const octCalendar = monthCalendar(OCT, "mon_fri", "BE");
    // Будни октября 2026: 22 (03.10 — суббота и праздник).
    const weekdays = octCalendar.map((c) => c.day).filter((d) => {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      return dow !== 0 && dow !== 6;
    });
    const emps = [emp({ id: MINI, full_name: "Maria Mini", start: "2025-01-01" })];
    /** История базы — весь месяц, как её считает worktime_month. */
    const fullMonth = (days: PayloadDay[]) => [
      {
        employee_id: MINI,
        month: "2026-10-01",
        worked_minutes: days.reduce((s, d) => s + (d.minutes ?? 0), 0),
        record_count: days.length,
        absence_dates: [],
      },
    ];
    const avgOf = (days: PayloadDay[], today: string) =>
      row(
        buildMonthView(payload({ month: OCT, employees: emps, days, history: fullMonth(days) }), rates, octCalendar, "BE", "mon_fri", today),
        MINI,
      ).findings.find((f) => f.code === "M-AVG6");

    it("шаблон 8 ч на все 22 будня (будущие дни заполнены) — M-AVG6 нет", () => {
      const days = weekdays.map((d) => work(MINI, d));
      expect(weekdays).toHaveLength(22);
      // До правки: 22 × 480 мин из истории ÷ 5 Werktage по сегодня = 2112 мин/день — ложный W.
      expect(avgOf(days, "2026-10-07")).toBeUndefined();
    });

    it("дни до сегодня по 10 ч — прогноз W по ним, будущий шаблон 8 ч не в счёт", () => {
      // 01, 02, 05, 06.10 — 600 мин; 07.10 (сегодня) и дальше — 480 мин шаблона.
      const days = weekdays.map((d) => (d < "2026-10-07" ? work(MINI, d, { minutes: 600 }) : work(MINI, d)));
      expect(avgOf(days, "2026-10-07")).toMatchObject({ severity: "I", params: { months: 1, avgMinutes: 600 } });
    });

    it("первое число: в идущем записей до сегодня нет — окно из 6 завершённых месяцев, нарушение «E» остаётся", () => {
      // Апрель–сентябрь 2026 по 10 ч: 6 полных месяцев сверх 8 ч → E. 01.10 записей ещё нет.
      const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
      const history = months.map((m) => ({
        employee_id: MINI,
        month: `${m}-01`,
        worked_minutes: 25 * 600,
        record_count: 25,
        absence_dates: [],
      }));
      const v = buildMonthView(
        payload({ month: OCT, employees: emps, days: [], history }),
        rates,
        octCalendar,
        "BE",
        "mon_fri",
        "2026-10-01",
      );
      expect(row(v, MINI).findings.find((f) => f.code === "M-AVG6")).toMatchObject({ severity: "E", params: { months: 6 } });
      // 02.10 с записью за 01.10: окно снова — 5 прошлых и идущий (апрель выпадает), тоже 6 месяцев.
      const next = buildMonthView(
        payload({ month: OCT, employees: emps, days: [work(MINI, "2026-10-01", { minutes: 600 })], history }),
        rates,
        octCalendar,
        "BE",
        "mon_fri",
        "2026-10-02",
      );
      expect(row(next, MINI).findings.find((f) => f.code === "M-AVG6")).toMatchObject({ severity: "E", params: { months: 6 } });
    });

    it("месяц прошёл — история базы целиком, знаменатель весь месяц", () => {
      const days = weekdays.map((d) => work(MINI, d));
      expect(avgOf(days, "2026-11-10")).toBeUndefined();
      const long = weekdays.map((d) => work(MINI, d, { minutes: 600 }));
      // 22 × 600 ÷ 26 Werktage (31 − 4 воскресенья − 03.10) ≈ 508 > 480.
      expect(avgOf(long, "2026-11-10")).toMatchObject({ severity: "I", params: { months: 1, avgMinutes: 508 } });
    });
  });
});

describe("buildMonthView: виртуальные дни из KEPwise", () => {
  // Октябрь 2026, Берлин. 03.10 — суббота и праздник: рабочий день только при неделе ÷6.
  const OCT = "2026-10";
  const AFTER = "2026-11-15";
  const octView = (p: Partial<MonthPayload>, week: "mon_fri" | "mon_sat" = "mon_fri", today = AFTER) =>
    buildMonthView(payload({ month: OCT, ...p }), rates, monthCalendar(OCT, week, "BE"), "BE", week, today);

  it("без часов по договору, только праздник 03.10 → тихая строка: no_records, без D-EMPTY и без no_contract_hours", () => {
    const v = octView({ employees: [emp({ id: BARE, weekly_hours: null })], days: [] }, "mon_sat");
    const r = row(v, BARE);
    expect(r.days["2026-10-03"]).toMatchObject({ code: "F", source: "kepwise" });
    expect(r.virtualDates).toEqual(["2026-10-03"]);
    expect(r.status).toBe("no_records");
    expect(r.findings.some((f) => f.code === "D-EMPTY")).toBe(false);
    expect(r.money.reason).not.toBe("no_contract_hours");
  });

  it("40 ч, больничный 2 дня + 18 ч работы → отработано 1080, отсутствие 960", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [work(MINI, "2026-10-01", { minutes: 600 }), work(MINI, "2026-10-02")],
      absences: [{ employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-06", kind: "sick" }],
    });
    const r = row(v, MINI);
    expect(r.workedMinutes).toBe(1080);
    expect(r.absenceMinutes).toBe(960);
    expect(r.days["2026-10-05"]).toMatchObject({ code: "K", source: "kepwise", confirmed: true });
    expect(r.virtualDates).toEqual(["2026-10-05", "2026-10-06"]);
    // Виртуальная K — не «K без больничного» и не работа на больничном.
    expect(r.findings.filter((f) => f.code === "D-ABS")).toEqual([]);
  });

  it("маска: hidden → X, деньги masked", () => {
    const v = octView({
      masked: true,
      pay_terms: null,
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [work(MINI, "2026-10-01")],
      absences: [{ employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "hidden" }],
    });
    const r = row(v, MINI);
    expect(r.days["2026-10-05"].code).toBe("X");
    expect(r.absenceMinutes).toBeNull();
    expect(r.money.reason).toBe("masked");
  });

  it("без часов по договору и виртуальный отпуск → no_contract_hours, даже без сохранённых дней", () => {
    const v = octView({
      employees: [emp({ id: BARE, weekly_hours: null })],
      days: [],
      absences: [{ employee_id: BARE, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "vacation" }],
    });
    const r = row(v, BARE);
    // Решение владельца 08.10: оплачиваемый виртуальный отпуск делает строку «с записями».
    expect(r.status).not.toBe("no_records");
    expect(r.absenceMinutes).toBeNull();
    expect(r.money.reason).toBe("no_contract_hours");
    expect(rowDot(r)).toBe("yellow");
  });

  it("неподтверждённый день шаблона на дату больничного заменяется виртуальной K", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [
        work(MINI, "2026-10-05", { source: "template", confirmed: false }),
        work(MINI, "2026-10-06", { source: "template", confirmed: false }),
      ],
      absences: [{ employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "sick" }],
    });
    const r = row(v, MINI);
    expect(r.days["2026-10-05"]).toMatchObject({ code: "K", source: "kepwise", minutes: null });
    expect(r.days["2026-10-06"]).toMatchObject({ source: "template", minutes: 480 });
    expect(r.workedMinutes).toBe(480);
    expect(r.absenceMinutes).toBe(480);
    expect(r.status).toBe("unconfirmed");
  });

  it("единственный неподтверждённый день шаблона скрыт виртуальной K — статус всё равно unconfirmed", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [work(MINI, "2026-10-05", { source: "template", confirmed: false })],
      absences: [{ employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "sick" }],
    });
    const r = row(v, MINI);
    expect(r.days["2026-10-05"]).toMatchObject({ code: "K", source: "kepwise" });
    expect(r.status).toBe("unconfirmed");
  });

  it("unconfirmedCount считает и скрытые отсутствием дни шаблона — кнопке «Подтвердить» есть что подтверждать", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [
        work(MINI, "2026-10-05", { source: "template", confirmed: false }),
        work(MINI, "2026-10-06", { source: "template", confirmed: false }),
        work(MINI, "2026-10-07", { source: "template", confirmed: false }),
        work(MINI, "2026-10-08"),
      ],
      absences: [
        { employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "sick" },
        { employee_id: MINI, starts_on: "2026-10-06", ends_on: "2026-10-06", kind: "other" },
      ],
    });
    const r = row(v, MINI);
    // В строке виден только 07.10; 05.10 под K, 06.10 скрыт «прочим».
    expect(Object.values(r.days).filter((d) => !d.confirmed)).toHaveLength(1);
    expect(r.status).toBe("unconfirmed");
    expect(r.unconfirmedCount).toBe(3);
    expect(r.unconfirmedHidden).toBe(2);
  });

  it("открытый больничный: K только в первый день, openSickSince — дата начала; у провайдера — null", () => {
    const absences = [{ employee_id: MINI, starts_on: "2026-09-28", ends_on: null, kind: "sick" as const }];
    const v = octView({ employees: [emp({ id: MINI, full_name: "Maria Mini" })], days: [], absences });
    const r = row(v, MINI);
    expect(r.openSickSince).toBe("2026-09-28");
    // Начат в сентябре: в октябре виртуальной K нет (правило «K только в первый день» не меняется).
    expect(r.virtualDates).toEqual([]);
    const masked = octView({
      masked: true,
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [],
      absences: [{ ...absences[0], kind: "hidden" }],
    });
    expect(row(masked, MINI).openSickSince).toBeNull();
    // Больничный с датой конца — не открытый.
    const closed = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [],
      absences: [{ ...absences[0], ends_on: "2026-10-02" }],
    });
    expect(row(closed, MINI).openSickSince).toBeNull();
  });

  it("неподтверждённый день шаблона в праздник без отсутствия виден (confirm его подтвердит, а не сотрёт)", () => {
    const v = octView(
      {
        employees: [emp({ id: MINI, full_name: "Maria Mini" })],
        days: [work(MINI, "2026-10-03", { source: "template", confirmed: false })],
      },
      "mon_sat",
    );
    const r = row(v, MINI);
    expect(r.days["2026-10-03"]).toMatchObject({ source: "template", minutes: 480 });
    expect(r.virtualDates).toEqual([]);
    expect(r.workedMinutes).toBe(480);
    expect(r.findings.some((f) => f.code === "D-SUNDAY" && f.date === "2026-10-03")).toBe(true);
  });

  it("неподтверждённый день шаблона на дате «прочего» не показывается и не считается (confirm его сотрёт)", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [
        work(MINI, "2026-10-05", { source: "template", confirmed: false }),
        work(MINI, "2026-10-06", { source: "template", confirmed: false }),
      ],
      absences: [{ employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "other" }],
    });
    const r = row(v, MINI);
    expect(r.days["2026-10-05"]).toBeUndefined();
    expect(r.days["2026-10-06"]).toMatchObject({ source: "template", minutes: 480 });
    expect(r.workedMinutes).toBe(480);
    expect(r.status).toBe("unconfirmed");
    expect(r.findings.filter((f) => f.code === "D-EMPTY").map((f) => f.date)).not.toContain("2026-10-05");
  });

  it("виртуальные дни закрывают D-EMPTY, а «прочее» без записи — тоже", () => {
    const v = octView({
      employees: [emp({ id: MINI, full_name: "Maria Mini" })],
      days: [work(MINI, "2026-10-01")],
      absences: [
        { employee_id: MINI, starts_on: "2026-10-02", ends_on: "2026-10-02", kind: "sick" },
        { employee_id: MINI, starts_on: "2026-10-05", ends_on: "2026-10-05", kind: "other" },
      ],
    });
    const empty = row(v, MINI).findings.filter((f) => f.code === "D-EMPTY").map((f) => f.date);
    expect(empty).not.toContain("2026-10-02");
    expect(empty).not.toContain("2026-10-05");
    expect(empty).toContain("2026-10-06");
  });

  it("M-AVG6 в идущем месяце: виртуальные дни не делают месяц «с записями»", () => {
    // Сентябрь 2026 BE: 26 Werktage × 9 ч. В октябре только больничный 01–02.10 (виртуальные K),
    // сегодня 07.10. Октябрь в окно не входит: месяцев 1, среднее 540.
    const v = octView(
      {
        employees: [emp({ id: MINI, full_name: "Maria Mini" })],
        days: [],
        absences: [{ employee_id: MINI, starts_on: "2026-10-01", ends_on: "2026-10-02", kind: "sick" }],
        history: [
          { employee_id: MINI, month: "2026-09-01", worked_minutes: 26 * 540, record_count: 26, absence_dates: [] },
          { employee_id: MINI, month: "2026-10-01", worked_minutes: 0, record_count: 0, absence_dates: ["2026-10-01", "2026-10-02"] },
        ],
      },
      "mon_fri",
      "2026-10-07",
    );
    const r = row(v, MINI);
    expect(r.virtualDates).toEqual(["2026-10-01", "2026-10-02"]);
    expect(r.findings.find((f) => f.code === "M-AVG6")).toMatchObject({ severity: "I", params: { months: 1, avgMinutes: 540 } });
  });
});

describe("buildMonthView: только оплачиваемое отсутствие KEPwise (решение владельца 08.10)", () => {
  // Февраль 2026, пн–пт: 20 рабочих дней. Отпуск на весь месяц, ни одного сохранённого дня.
  const allMonth = (kind: "vacation" | "sick" | "unpaid") => [
    { employee_id: MINI, starts_on: "2026-02-01", ends_on: "2026-02-28", kind },
  ];
  const vac = (p: Partial<MonthPayload> = {}) =>
    view({
      employees: [emp({ id: MINI, full_name: "Maria Mini", weekly_hours: 40 })],
      days: [],
      absences: allMonth("vacation"),
      ...p,
    });

  it("отпуск весь месяц, 40 ч, брутто 300 € → с записями, M-MILO, точка красная", () => {
    const r = row(vac({ employee_months: [{ employee_id: MINI, month: "2026-02-01", gross_cents: 30000, paid_on: null, note: null, added_manually: false }] }), MINI);
    expect(r.status).not.toBe("no_records");
    expect(r.workedMinutes).toBe(0);
    expect(r.absenceMinutes).toBe(20 * 480);
    expect(r.money.verdict).toBe("fail");
    expect(r.findings.some((f) => f.code === "M-MILO")).toBe(true);
    // D-EMPTY включается только при сохранённых днях — здесь его нет.
    expect(r.findings.some((f) => f.code === "D-EMPTY")).toBe(false);
    expect(rowDot(r)).toBe("red");
  });

  it("тот же отпуск без брутто, ставки и оклада → жёлтая точка", () => {
    const r = row(vac(), MINI);
    expect(r.status).not.toBe("no_records");
    expect(r.money.minimumCents).not.toBeNull();
    expect(rowDot(r)).toBe("yellow");
  });

  it("больничный весь месяц — тоже «с записями»", () => {
    expect(row(vac({ absences: allMonth("sick") }), MINI).status).not.toBe("no_records");
  });

  it("только неоплачиваемый отпуск (UU) → нет записей, точки нет", () => {
    const r = row(vac({ absences: allMonth("unpaid") }), MINI);
    expect(r.status).toBe("no_records");
    expect(rowDot(r)).toBeNull();
  });

  it("только праздник (F), без часов по договору → нет записей, точки нет", () => {
    // 03.10.2026 — суббота: рабочий день только при неделе пн–сб.
    const OCT = "2026-10";
    const v = buildMonthView(
      payload({ month: OCT, employees: [emp({ id: BARE, weekly_hours: null })], days: [] }),
      rates,
      monthCalendar(OCT, "mon_sat", "BE"),
      "BE",
      "mon_sat",
      "2026-11-15",
    );
    const r = row(v, BARE);
    expect(r.virtualDates).toEqual(["2026-10-03"]);
    expect(r.status).toBe("no_records");
    expect(rowDot(r)).toBeNull();
  });
});

describe("employeeNav", () => {
  const ids = ["a", "b", "c", "d"];
  it("следующий по кругу и следующий без часов", () => {
    expect(employeeNav("b", ids, ["a", "d"])).toEqual({ nextEmployeeId: "c", nextWithoutHoursId: "d" });
    expect(employeeNav("d", ids, ["a", "d"])).toEqual({ nextEmployeeId: "a", nextWithoutHoursId: "a" });
  });
  it("один сотрудник или не в составе", () => {
    expect(employeeNav("a", ["a"], ["a"])).toEqual({ nextEmployeeId: null, nextWithoutHoursId: null });
    expect(employeeNav("z", ids, ["c"])).toEqual({ nextEmployeeId: "a", nextWithoutHoursId: "c" });
  });
});

describe("buildEmployeeView", () => {
  const ep = (p: Partial<MonthPayload> = {}) => ({
    ...payload(p),
    journal: [
      { id: "j1", kind: "day_set", work_date: "2026-02-02", before: null, after: { code: null }, source: "manual", reason: null, actor_name: "Olga", batch_id: "b1", created_at: "2026-02-02T18:00:00Z" },
    ],
    member_ids: [BARE, MINI],
    member_ids_without_hours: [BARE],
  });
  it("строка, журнал, вся история ставок, навигация", () => {
    const v = buildEmployeeView(
      ep({
        pay_terms: [
          { id: "t0", employee_id: MINI, valid_from: "2026-01-01", kind: "hourly", amount_cents: 1000, created_at: "2025-12-01T00:00:00Z", voided_at: "2025-12-02T00:00:00Z", void_reason: "Tippfehler" },
          { id: "t1", employee_id: MINI, valid_from: "2026-01-01", kind: "hourly", amount_cents: 1500, created_at: "2025-12-02T00:00:00Z", voided_at: null, void_reason: null },
        ],
      }),
      MINI, rates, calendar, "BE", "mon_fri", PAST,
    );
    expect(v?.row.employeeId).toBe(MINI);
    expect(v?.row.money.verdict).toBe("rate_ok_hours_unknown");
    expect(v?.payTerms?.map((t) => t.id)).toEqual(["t0", "t1"]);
    expect(v?.payTerms?.[0].voidReason).toBe("Tippfehler");
    expect(v?.journal[0]).toMatchObject({ actorName: "Olga", workDate: "2026-02-02", batchId: "b1" });
    expect(v?.nextEmployeeId).toBe(BARE);
    expect(v?.nextWithoutHoursId).toBe(BARE);
    expect(v?.tracking).toBe(true);
  });
  it("маска: ставок нет (null), причина денег — masked даже без X", () => {
    const v = buildEmployeeView(ep({ masked: true, pay_terms: null }), MINI, rates, calendar, "BE", "mon_fri", PAST);
    expect(v?.payTerms).toBeNull();
    expect(v?.row.money.reason).toBe("masked");
    expect(v?.masked).toBe(true);
  });
  it("сотрудника нет в ответе → null", () => {
    expect(buildEmployeeView(ep(), "00000000-0000-4000-8000-000000000099", rates, calendar, "BE", "mon_fri", PAST)).toBeNull();
  });
});

describe("templateBlockedDates: даты, которые шаблон не трогает (§ 3.4)", () => {
  it("виртуальные K/U/UU/F и закрытые «прочим» рабочие дни; выходные и чужие отсутствия — нет", () => {
    // Февраль 2026 BE: праздников нет. 07.02 — суббота.
    const p = payload({
      absences: [
        { employee_id: MINI, starts_on: "2026-02-02", ends_on: "2026-02-03", kind: "sick" },
        { employee_id: MINI, starts_on: "2026-02-06", ends_on: "2026-02-09", kind: "vacation" },
        { employee_id: MINI, starts_on: "2026-02-10", ends_on: "2026-02-10", kind: "unpaid" },
        { employee_id: MINI, starts_on: "2026-02-11", ends_on: "2026-02-11", kind: "other" },
        { employee_id: BARE, starts_on: "2026-02-12", ends_on: "2026-02-12", kind: "sick" },
      ],
    });
    const blocked = templateBlockedDates(p, MINI, calendar, "BE");
    // 02–03.02 — сохранённые подтверждённые дни сильнее отсутствия: не виртуальные.
    expect([...blocked].sort()).toEqual(["2026-02-06", "2026-02-09", "2026-02-10", "2026-02-11"]);
  });
  it("праздник земли — тоже виртуальный день", () => {
    const may = "2026-05";
    const cal = monthCalendar(may, "mon_fri", "BE");
    const blocked = templateBlockedDates(payload({ month: may, days: [] }), BARE, cal, "BE");
    expect(blocked.has("2026-05-01")).toBe(true);
    expect(blocked.has("2026-05-04")).toBe(false);
  });
  it("без земли праздников нет", () => {
    const may = "2026-05";
    const cal = monthCalendar(may, "mon_fri", null);
    expect(templateBlockedDates(payload({ month: may, days: [] }), BARE, cal, null).size).toBe(0);
  });
  it("неподтверждённый день шаблона под отсутствием — дата заблокирована", () => {
    const p = payload({
      days: [work(MINI, "2026-02-04", { source: "template", confirmed: false })],
      absences: [{ employee_id: MINI, starts_on: "2026-02-04", ends_on: "2026-02-04", kind: "sick" }],
    });
    expect(templateBlockedDates(p, MINI, calendar, "BE").has("2026-02-04")).toBe(true);
  });
  it("открытый больничный: «Заполнить будни» не трогает даты с его начала", () => {
    const p = payload({
      absences: [{ employee_id: MINI, starts_on: "2026-02-18", ends_on: null, kind: "sick" }],
    });
    const blocked = templateBlockedDates(p, MINI, calendar, "BE");
    expect(blocked.has("2026-02-17")).toBe(false);
    expect(blocked.has("2026-02-18")).toBe(true);
    expect(blocked.has("2026-02-27")).toBe(true);
    // Начат в прошлом месяце — заблокирован весь месяц.
    const before = payload({ absences: [{ employee_id: MINI, starts_on: "2026-01-20", ends_on: null, kind: "sick" }] });
    expect(templateBlockedDates(before, MINI, calendar, "BE").has("2026-02-02")).toBe(true);
    // Маска провайдера: вид скрыт — правило не включается (шаблон ему и так закрыт).
    const masked = payload({ masked: true, absences: [{ employee_id: MINI, starts_on: "2026-02-18", ends_on: null, kind: "hidden" }] });
    expect(templateBlockedDates(masked, MINI, calendar, "BE").has("2026-02-19")).toBe(false);
  });
  it("сотрудника нет в составе — пусто", () => {
    expect(templateBlockedDates(payload(), "00000000-0000-4000-8000-0000000000ff", calendar, "BE").size).toBe(0);
  });
});

describe("exportSnapshot: отпечаток месяца для worktime_mark_exported (§ 3.8)", () => {
  it("по строкам таблицы: {employee_id: {worked, absence, paid}}; trackingOff не входит", () => {
    const v = view({
      absences: [{ employee_id: MINI, starts_on: "2026-02-04", ends_on: "2026-02-04", kind: "vacation" }],
    });
    const snap = exportSnapshot(v);
    expect(Object.keys(snap).sort()).toEqual([BARE, MINI].sort());
    expect(snap[MINI]).toEqual(rowFingerprint(row(v, MINI)));
    expect(snap[MINI].worked).toBe(960);
    expect(snap[OFF]).toBeUndefined();
  });
  it("пустой месяц — пустой объект", () => {
    expect(exportSnapshot(view({ employees: [], days: [] }))).toEqual({});
  });
});
