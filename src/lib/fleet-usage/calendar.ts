// src/lib/fleet-usage/calendar.ts — календарь месяца листа «Использование машин».
//
// Колонки листа — дни, когда фирма работает: пн–пт или пн–сб (`vacation_week`,
// 134). Воскресенья (и субботы у пн–пт) не выводятся вовсе. Праздник земли,
// выпавший на рабочий день, — колонка «F»; 24.12 и 31.12 — «B» (на бумаге клиента
// так): обе видны, но пусты и в рабочие дни не входят (спек, решение 5).
// Чистые функции над ISO-датами, арифметика в UTC — летнее время день не сдвигает.
import type { FederalState, VacationWeek } from "@/types/database";
import { publicHolidays, type HolidayKey } from "@/lib/scheduling/holidays";
import { addDays, weekday } from "@/lib/tourenplanung/week";

export type DayKind = "work" | "F" | "B";

export interface MonthDay {
  day: string;
  kind: DayKind;
  /** Ключ праздника у колонки «F». */
  holiday?: HolidayKey;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** «2026-10» → да; мусор → нет. Год — в разумных пределах. */
export function isMonth(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = MONTH_RE.exec(v);
  return Boolean(m && Number(m[1]) >= 2000 && Number(m[1]) <= 2100);
}

/** Месяц из адреса или текущий (по «сегодня» фирмы). Будущий месяц не открываем дальше следующего. */
export function resolveMonth(param: string | null | undefined, today: string): string {
  const current = today.slice(0, 7);
  if (!isMonth(param)) return current;
  const next = shiftMonth(current, 1);
  return param > next ? current : param;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function monthBounds(month: string): { first: string; last: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first: `${month}-01`, last };
}

/** Все календарные дни месяца, включая выходные и праздники: месячный лист курьеров от рабочей недели не зависит. */
export function monthDates(month: string): string[] {
  const { first, last } = monthBounds(month);
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Дни-колонки месяца. `state` — земля локации (или компании); null — праздников
 * не знаем, и «F» не бывает (экран и файл говорят об этом примечанием).
 */
export function monthCalendar(month: string, week: VacationWeek, state: FederalState | null): MonthDay[] {
  const { first, last } = monthBounds(month);
  const holidays = state ? publicHolidays(Number(month.slice(0, 4)), state) : new Map<string, HolidayKey>();
  const lastDow = week === "mon_sat" ? 6 : 5;
  const out: MonthDay[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const dow = weekday(d);
    if (dow === 0 || dow > lastDow) continue;
    const h = holidays.get(d);
    if (h) out.push({ day: d, kind: "F", holiday: h });
    else if (d.endsWith("-12-24") || d.endsWith("-12-31")) out.push({ day: d, kind: "B" });
    else out.push({ day: d, kind: "work" });
  }
  return out;
}

/** Рабочие дни месяца — шапка «Dezember 2025 – 19 Werktage». */
export function workdayCount(calendar: readonly MonthDay[]): number {
  return calendar.filter((d) => d.kind === "work").length;
}
