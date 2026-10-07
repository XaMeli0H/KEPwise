import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import type { FindingCode } from "./checks";
import type { WageRate } from "./rates";
import { buildEmployeeView, buildMonthView, employeeNav, type MonthPayload, type PayloadDay, type PayloadEmployee } from "./view";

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
  starts_at: null,
  ends_at: null,
  pause_minutes: null,
  code: null,
  absent_minutes: null,
  net_minutes: null,
  written_minutes: null,
  recorded_on: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

/** Рабочий день 08:00–16:30, пауза 30 → 480 мин (время — как отдаёт Postgres). */
const work = (employee_id: string, work_date: string, p: Partial<PayloadDay> = {}) =>
  day({ employee_id, work_date, starts_at: "08:00:00", ends_at: "16:30:00", pause_minutes: 30, net_minutes: 480, ...p });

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
  prev_days: [],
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
  it("часы и дни приводятся к HH:MM, net считается", () => {
    const v = view();
    const r = row(v, MINI);
    expect(r.workedMinutes).toBe(960);
    expect(r.days["2026-02-02"].startsAt).toBe("08:00");
    expect(r.days["2026-02-02"].endsAt).toBe("16:30");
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
  it("exportDelta из export_snapshot и текущих сумм", () => {
    const v = view({
      exported_at: "2026-03-02T10:00:00+00:00",
      changed_after_export: true,
      export_snapshot: { [MINI]: 480, [BARE]: 0 },
      changed_employee_ids: [MINI],
    });
    expect(v.exportedAt).toBe("2026-03-02T10:00:00+00:00");
    expect(v.changedAfterExport).toBe(true);
    expect(row(v, MINI).exportDelta).toEqual({ before: 480, after: 960 });
    expect(row(v, BARE).exportDelta).toBeNull();
  });
  it("после переезда: exported_at null, но базовая цифра из другой локации", () => {
    const v = view({ exported_at: null, changed_after_export: true, export_snapshot: { [MINI]: 900 }, changed_employee_ids: [MINI] });
    expect(v.exportedAt).toBeNull();
    expect(v.changedAfterExport).toBe(true);
    expect(row(v, MINI).exportDelta).toEqual({ before: 900, after: 960 });
  });
  it("сотрудник изменён после выгрузки, а в выгрузке его не было → before 0", () => {
    const v = view({ exported_at: "2026-03-02T10:00:00Z", changed_after_export: true, export_snapshot: {}, changed_employee_ids: [MINI] });
    expect(row(v, MINI).exportDelta).toEqual({ before: 0, after: 960 });
  });
  it("часы совпадают с выгрузкой → без «в выгрузке X → сейчас X», плашка месяца остаётся", () => {
    const v = view({
      exported_at: "2026-03-02T10:00:00Z",
      changed_after_export: true,
      export_snapshot: { [MINI]: 960 },
      changed_employee_ids: [MINI],
    });
    expect(row(v, MINI).exportDelta).toBeNull();
    expect(v.changedAfterExport).toBe(true);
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
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: null, gross_cents: null, paid_on: null, note: null, added_manually: false },
      ],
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
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: null, gross_cents: null, paid_on: "2026-03-15", note: null, added_manually: false },
      ],
    });
    expect(codes(v, MINI)).not.toContain("M-PAYDATE");
    expect(codes(v, BARE)).toContain("M-PAYDATE");
  });
  it("минджобер выше границы → M-MINIJOB по брутто", () => {
    const v = view({
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: null, gross_cents: 70000, paid_on: null, note: null, added_manually: false },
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
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: null, gross_cents: 500000, paid_on: null, note: null, added_manually: false },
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
      days: [work(MINI, "2026-02-02"), day({ employee_id: MINI, work_date: "2026-02-03", code: "SU", starts_at: "07:00:00", ends_at: "11:00:00", pause_minutes: 0, net_minutes: 240 })],
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: null, gross_cents: 500000, paid_on: null, note: null, added_manually: false },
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
  it("U без отпуска в KEPwise → D-ABS; больничный без конца покрывает месяц", () => {
    const v = view({
      days: [day({ employee_id: MINI, work_date: "2026-02-03", code: "U" }), work(MINI, "2026-02-20")],
      absences: [{ employee_id: MINI, starts_on: "2026-02-10", ends_on: null, kind: "sick" }],
    });
    const abs = row(v, MINI).findings.filter((f) => f.code === "D-ABS");
    expect(abs.map((f) => f.date)).toEqual(["2026-02-03", "2026-02-20"]);
  });
  it("D-REST по prev_days: 31.01 до 23:00, 01.02 с 08:00", () => {
    const v = view({
      prev_days: [{ employee_id: MINI, work_date: "2026-01-31", starts_at: "15:00:00", ends_at: "23:00:00" }],
      days: [day({ employee_id: MINI, work_date: "2026-02-01", starts_at: "08:00:00", ends_at: "12:00:00", net_minutes: 240 })],
    });
    expect(row(v, MINI).findings.find((f) => f.code === "D-REST")).toMatchObject({ severity: "E", date: "2026-02-01", params: { restMinutes: 540 } });
  });
  it("ночная смена считается датой начала", () => {
    const v = view({
      days: [day({ employee_id: MINI, work_date: "2026-02-27", starts_at: "22:00:00", ends_at: "06:00:00", pause_minutes: 30, net_minutes: 450 })],
    });
    expect(row(v, MINI).workedMinutes).toBe(450);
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
    expect(row(v, MINI).findings.find((f) => f.code === "M-AVG6")).toMatchObject({ severity: "W", params: { months: 1, avgMinutes: 540 } });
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
        worked_minutes: days.reduce((s, d) => s + (d.net_minutes ?? 0), 0),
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
      const days = weekdays.map((d) => (d < "2026-10-07" ? work(MINI, d, { ends_at: "18:30:00", net_minutes: 600 }) : work(MINI, d)));
      expect(avgOf(days, "2026-10-07")).toMatchObject({ severity: "W", params: { months: 1, avgMinutes: 600 } });
    });

    it("месяц прошёл — история базы целиком, знаменатель весь месяц", () => {
      const days = weekdays.map((d) => work(MINI, d));
      expect(avgOf(days, "2026-11-10")).toBeUndefined();
      const long = weekdays.map((d) => work(MINI, d, { ends_at: "18:30:00", net_minutes: 600 }));
      // 22 × 600 ÷ 26 Werktage (31 − 4 воскресенья − 03.10) ≈ 508 > 480.
      expect(avgOf(long, "2026-11-10")).toMatchObject({ severity: "W", params: { months: 1, avgMinutes: 508 } });
    });
  });
  it("M-SUM: Summe с листа", () => {
    const v = view({
      employee_months: [
        { employee_id: MINI, month: "2026-02-01", written_total_minutes: 1000, gross_cents: null, paid_on: null, note: null, added_manually: false },
      ],
    });
    expect(codes(v, MINI)).toContain("M-SUM");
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
