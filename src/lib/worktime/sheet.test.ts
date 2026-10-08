import { describe, expect, it } from "vitest";
import { monthCalendar } from "@/lib/fleet-usage/calendar";
import type { SheetCell } from "./sheet";
import type { WageRate } from "./rates";
import { buildJournalSheet, buildWorktimeSheets } from "./sheet";
import {
  buildMonthView,
  type JournalEntry,
  type MonthPayload,
  type PayloadDay,
  type PayloadEmployee,
} from "./view";

// Февраль 2026, Берлин, пн–пт; 01.02 — воскресенье, 28 колонок (все дни месяца).
const MONTH = "2026-02";
const calendar = monthCalendar(MONTH, "mon_fri", "BE");
const rates: WageRate[] = [{ id: "r26", validFrom: "2026-01-01", wageCents: 1390, minijobLimitCents: 60300, voidedAt: null }];

const ANNA = "00000000-0000-4000-8000-000000000001";
const BORIS = "00000000-0000-4000-8000-000000000002";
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

/** 20 рабочих дней по 8:00 (с 02.02, пропуская выходные) = 160:00. */
function annaDays(): PayloadDay[] {
  const out: PayloadDay[] = [];
  for (const w of calendar.filter((c) => c.kind === "work").slice(0, 20)) {
    out.push(
      day({ employee_id: ANNA, work_date: w.day, minutes: 480 }),
    );
  }
  return out;
}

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
    emp({ id: ANNA, full_name: "Anna Arbeit", employee_code: "A1" }),
    emp({ id: BORIS, full_name: "Boris Bare" }),
    emp({ id: OFF, full_name: "Tom Off", tracking: false }),
  ],
  days: [
    ...annaDays(),
    // Суббота 07.02 — 7:30.
    day({ employee_id: ANNA, work_date: "2026-02-07", minutes: 450 }),
    // Полтора часа в воскресенье 01.02.
    day({ employee_id: ANNA, work_date: "2026-02-01", minutes: 90 }),
    day({ employee_id: OFF, work_date: "2026-02-02", minutes: 240 }),
  ],
  employee_months: [],
  absences: [],
  history: [],
  pay_terms: [],
  ...p,
});

const build = (p: Partial<MonthPayload> = {}) =>
  buildWorktimeSheets(buildMonthView(payload(p), rates, calendar, "BE", "mon_fri", "2026-03-15"));

describe("buildWorktimeSheets: обзор", () => {
  const { overview } = build();

  it("заголовки по-немецки: шапка, все дни месяца, итоги", () => {
    expect(overview.headers.slice(0, 3)).toEqual(["Pers.-Nr.", "Name", "01.02"]);
    expect(overview.headers).toHaveLength(2 + 28 + 5);
    expect(overview.headers.slice(-5)).toEqual(["Stunden", "Abwesenheit", "Bezahlte Stunden", "Mindestlohn-Minimum €", "Ergebnis"]);
    expect(overview.headers[2 + 27]).toBe("28.02");
  });

  it("строка на каждого из rows; «учёт не ведётся» не выгружается", () => {
    expect(overview.rows.map((r) => r[1])).toEqual(["Anna Arbeit", "Boris Bare"]);
  });

  it("«Stunden» — часы:минуты суммой дней, ночная смена на дату начала", () => {
    const anna = overview.rows[0];
    // 20 × 8:00 + 7:30 (ночь 07.02) + 1:30 (01.02) = 169:00
    expect(anna[30]).toBe("169:00");
    expect(anna[0]).toBe("A1");
    // 07.02 — колонка 7-го числа, часы ночной смены
    expect(anna[2 + 6]).toBe("7:30");
    // 01.02 — воскресенье, тоже в колонке
    expect(anna[2]).toBe("1:30");
  });

  it("голый сотрудник — пустые клетки, нулевые часы, номер пуст", () => {
    const boris = overview.rows[1];
    expect(boris[0]).toBe("");
    expect(boris.slice(2, 30).every((c) => c === "")).toBe(true);
    expect(boris[30]).toBe("0:00");
    // Без записей вердикт не пишем: «Ergebnis» прямо говорит, что записей нет.
    expect(boris.at(-1)).toBe("Keine Einträge");
  });

  it("минимум — числом в евро, когда посчитан целиком", () => {
    const anna = overview.rows[0];
    expect(typeof anna[33]).toBe("number");
  });
});

describe("buildWorktimeSheets: только отпуск из KEPwise (решение владельца 08.10)", () => {
  it("отпуск весь месяц без сохранённых дней — в «Ergebnis» вердикт, а не «Keine Einträge»", () => {
    const { overview } = build({
      absences: [{ employee_id: BORIS, starts_on: "2026-02-01", ends_on: "2026-02-28", kind: "vacation" }],
      employee_months: [{ employee_id: BORIS, month: "2026-02-01", gross_cents: 30000, paid_on: null, note: null, added_manually: false }],
    });
    const boris = overview.rows[1];
    expect(boris[30]).toBe("0:00");
    expect(typeof boris[33]).toBe("number");
    expect(boris.at(-1)).not.toBe("Keine Einträge");
    expect(String(boris.at(-1))).toMatch(/€/);
  });
});

describe("buildWorktimeSheets: неполный минимум", () => {
  it("отпуск без часов по договору → текст «≥ …», а не заниженное число", () => {
    const { overview } = build({
      employees: [emp({ id: ANNA, full_name: "Anna Arbeit", weekly_hours: null })],
      days: [
        day({ employee_id: ANNA, work_date: "2026-02-02", minutes: 480 }),
        day({ employee_id: ANNA, work_date: "2026-02-03", code: "K" }),
      ],
    });
    expect(overview.rows[0][33]).toBe("≥ 111,20");
  });
});

describe("buildWorktimeSheets: дни", () => {
  const { days } = build();

  it("заголовки по-немецки, без Beginn/Ende", () => {
    expect(days.headers).toEqual(["Pers.-Nr.", "Name", "Datum", "Stunden", "Code", "Abwesenheit", "Quelle"]);
    expect(days.headers).not.toContain("Beginn");
    expect(days.headers).not.toContain("Ende");
  });

  it("рабочий день — часы без источника", () => {
    const night = days.rows.find((r) => r[2] === "07.02.2026");
    expect(night).toEqual(["A1", "Anna Arbeit", "07.02.2026", "7:30", "", "", ""]);
  });

  it("виртуальная U из отпуска — отдельная строка с «aus KEPwise»", () => {
    const withLeave = buildWorktimeSheets(
      buildMonthView(
        payload({
          employees: [emp({ id: ANNA, full_name: "Anna Arbeit", employee_code: "A1" })],
          days: [day({ employee_id: ANNA, work_date: "2026-02-02", minutes: 510 })],
          absences: [{ employee_id: ANNA, starts_on: "2026-02-03", ends_on: "2026-02-03", kind: "vacation" }],
        }),
        rates,
        calendar,
        "BE",
        "mon_fri",
        "2026-03-15",
      ),
    ).days;
    expect(withLeave.rows).toHaveLength(2);
    expect(withLeave.rows[0]).toEqual(["A1", "Anna Arbeit", "02.02.2026", "8:30", "", "", ""]);
    expect(withLeave.rows[1][2]).toBe("03.02.2026");
    expect(withLeave.rows[1][4]).toBe("U");
    expect(withLeave.rows[1][6]).toBe("aus KEPwise");
  });

  it("строки по датам, у человека без дней строк нет", () => {
    const annaDates = days.rows.filter((r) => r[1] === "Anna Arbeit").map((r) => r[2] as string);
    expect(annaDates).toEqual([...annaDates].sort((a, b) => a.split(".").reverse().join().localeCompare(b.split(".").reverse().join())));
    expect(days.rows.some((r) => r[1] === "Boris Bare")).toBe(false);
    expect(days.rows.some((r) => r[1] === "Tom Off")).toBe(false);
  });
});

describe("buildWorktimeSheets: отсутствие по дням", () => {
  const sheets = build({
    employees: [emp({ id: ANNA, full_name: "Anna Arbeit", employee_code: "A1" })],
    days: [
      day({ employee_id: ANNA, work_date: "2026-02-02", minutes: 480 }),
      day({ employee_id: ANNA, work_date: "2026-02-04", code: "SU", absent_minutes: 120 }),
      day({ employee_id: ANNA, work_date: "2026-02-05", code: "U" }),
    ],
    absences: [{ employee_id: ANNA, starts_on: "2026-02-03", ends_on: "2026-02-03", kind: "vacation" }],
  });
  const toMin = (s: SheetCell) => (s === "" ? 0 : String(s).split(":").map(Number).reduce((h, m) => h * 60 + m, 0));

  it("колонка Abwesenheit в Tage складывается в итог обзора (виртуальная U и сохранённые SU, U)", () => {
    const col = sheets.days.rows.map((r) => toMin(r[5]));
    expect(col.filter((m) => m > 0)).toHaveLength(3);
    expect(col.reduce((a, b) => a + b, 0)).toBe(toMin(sheets.overview.rows[0][2 + 28 + 1]));
  });

  it("«Bezahlte Stunden» = отработано + отсутствие", () => {
    const row = sheets.overview.rows[0];
    expect(toMin(row[2 + 28 + 2])).toBe(toMin(row[2 + 28]) + toMin(row[2 + 28 + 1]));
    expect(row[2 + 28 + 2]).not.toBe("");
  });

  it("отсутствие не посчитать → «Bezahlte Stunden» пусто", () => {
    const r = build({
      employees: [emp({ id: ANNA, full_name: "Anna Arbeit", weekly_hours: null })],
      days: [day({ employee_id: ANNA, work_date: "2026-02-03", code: "U" })],
    });
    expect(r.overview.rows[0][2 + 28 + 2]).toBe("");
  });
});

describe("buildWorktimeSheets: маска провайдера", () => {
  const masked = build({
    masked: true,
    days: [day({ employee_id: ANNA, work_date: "2026-02-03", code: "X" })],
    employees: [emp({ id: ANNA, full_name: "Anna Arbeit", employee_code: "A1" })],
  });

  it("X — пустая клетка и в обзоре, и в днях", () => {
    expect(masked.overview.rows[0][2 + 2]).toBe("");
    expect(masked.days.rows).toHaveLength(1);
    expect(masked.days.rows[0][4]).toBe("");
    expect(JSON.stringify(masked)).not.toContain('"X"');
  });

  it("деньги скрыты: минимум пуст", () => {
    expect(masked.overview.rows[0][33]).toBe("");
  });
});

describe("buildJournalSheet", () => {
  const ev = (p: Partial<JournalEntry>): JournalEntry => ({
    id: "e1",
    kind: "day_set",
    workDate: "2026-02-03",
    before: null,
    after: { date: "2026-02-03", minutes: 510, code: null, absent_minutes: null, source: "manual", confirmed: true },
    source: "manual",
    reason: null,
    actorName: "Frau Buchhalter",
    batchId: "b1",
    createdAt: "2026-03-05T09:30:00Z",
    ...p,
  });

  it("заголовки по-немецки", () => {
    expect(buildJournalSheet([]).headers).toEqual(["Zeitpunkt", "Datum", "Änderung", "vorher", "nachher", "durch", "Grund"]);
  });

  it("день шаблона, убранный из-за отсутствия: «Änderung» говорит это словами, в «Grund» — причина человека", () => {
    const { rows } = buildJournalSheet(
      [
        ev({
          kind: "day_cleared",
          source: "absence",
          reason: "Nachtrag Urlaub",
          before: { date: "2026-02-03", minutes: 480, code: null, absent_minutes: null, source: "template", confirmed: false },
          after: null,
        }),
      ],
      { timezone: "Europe/Berlin" },
    );
    expect(rows[0][2]).toBe("Vorlagetag wegen Abwesenheit entfernt");
    expect(rows[0][6]).toBe("Nachtrag Urlaub");
  });

  it("строка дня: время в поясе фирмы, было → стало, кто и причина", () => {
    const { rows } = buildJournalSheet([ev({ reason: "Korrektur" })], { timezone: "Europe/Berlin" });
    expect(rows).toHaveLength(1);
    const [when, date, change, before, after, by, reason] = rows[0];
    expect(when).toContain("05.03.2026");
    expect(when).toContain("10:30");
    expect(date).toBe("03.02.2026");
    expect(change).toBe("Tag eingetragen");
    expect(before).toBe("leer");
    expect(String(after)).toContain("8:30");
    expect(by).toBe("Frau Buchhalter");
    expect(reason).toBe("Korrektur");
  });

  it("событие месяца — по строке на изменённое поле, без даты", () => {
    const { rows } = buildJournalSheet([
      ev({
        kind: "employee_month_set",
        workDate: null,
        before: { gross_cents: null, note: null },
        after: { gross_cents: 210000, note: "ok" },
      }),
    ]);
    expect(rows.length).toBe(2);
    expect(rows[0][1]).toBe("");
    expect(String(rows[0][2])).toContain(": ");
  });

  it("неизвестный вид остаётся строкой журнала", () => {
    const { rows } = buildJournalSheet([ev({ kind: "something_new", workDate: null, before: null, after: null })]);
    expect(rows).toHaveLength(1);
  });
});
