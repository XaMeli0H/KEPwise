// Отсутствия для дашборда «Сотрудники»: кто отсутствует по дням на две недели
// вперёд (владелец 05.10 — вместо дней отсутствий за 12 месяцев).
// Чистые функции: «сегодня» приходит снаружи, часов и базы здесь нет.
import type { AbsenceKind } from "@/lib/personnel/absence-history";
import type { HolidayKey } from "@/lib/scheduling/holidays";
import type { VacationWeek } from "@/lib/scheduling/vacation";
import { addDays, weekday } from "@/lib/tourenplanung/week";

export type AbsenceRow = {
  employee_id: string;
  kind: AbsenceKind;
  starts_on: string;
  ends_on: string | null; // null — больничный ещё не закрыт
};

export type AbsenceDay = {
  date: string;
  vacation: number;
  sick: number;
  other: number;
  /** Выходной по неделе компании или праздник земли: провал столбика объясним. */
  offDay: boolean;
  holiday?: HolidayKey;
};

type Bucket = "vacation" | "sick" | "other";
// Один человек в день — один раз: больничный важнее отпуска, отпуск — прочего.
const RANK: Record<Bucket, number> = { sick: 3, vacation: 2, other: 1 };
const bucketOf = (kind: AbsenceKind): Bucket => (kind === "sick" ? "sick" : kind === "vacation" ? "vacation" : "other");

/**
 * Сколько РАЗНЫХ людей отсутствует в каждый из `days` дней с `today`
 * включительно, стопкой: отпуск / больничный / прочее (без сохранения + прочее).
 * Человек в архиве не считается с дня архива; карточки, которой нет в
 * `employees`, нет и на графике. Открытый больничный (ends_on null) тянется до
 * конца окна. Выходные и праздники остаются столбиками, но с пометкой offDay:
 * воскресенье всегда, суббота — кроме недели `mon_sat`.
 */
export function dailyAbsences(
  rows: AbsenceRow[],
  employees: { id: string; archived_on: string | null }[],
  today: string,
  opts: { days?: number; week: VacationWeek; holidays: ReadonlyMap<string, HolidayKey> },
): { days: AbsenceDay[]; openSick: boolean } {
  const n = opts.days ?? 14;
  const dates = Array.from({ length: n }, (_, i) => addDays(today, i));
  const last = dates[n - 1];
  const archivedOn = new Map(employees.map((e) => [e.id, e.archived_on]));

  // Для каждого дня — лучший вид отсутствия каждого человека.
  const perDay = dates.map(() => new Map<string, Bucket>());
  let openSick = false;
  for (const r of rows) {
    if (!archivedOn.has(r.employee_id)) continue;
    const archived = archivedOn.get(r.employee_id) ?? null;
    const end = r.ends_on ?? last;
    if (r.starts_on > last || end < today) continue;
    const b = bucketOf(r.kind);
    let counted = false;
    dates.forEach((d, i) => {
      if (d < r.starts_on || d > end) return;
      if (archived !== null && d >= archived) return;
      counted = true;
      const prev = perDay[i].get(r.employee_id);
      if (!prev || RANK[b] > RANK[prev]) perDay[i].set(r.employee_id, b);
    });
    if (counted && r.kind === "sick" && r.ends_on === null) openSick = true;
  }

  const days = dates.map((date, i): AbsenceDay => {
    const count = { vacation: 0, sick: 0, other: 0 };
    for (const b of perDay[i].values()) count[b] += 1;
    return { date, ...count, ...offDayOf(date, opts.week, opts.holidays) };
  });
  return { days, openSick };
}

/**
 * Нерабочий ли день для графиков по дням: воскресенье всегда, суббота — кроме
 * недели `mon_sat`, и праздник земли. Одно правило на «Отсутствуют по дням» и
 * «Свободные машины по дням».
 */
export function offDayOf(
  date: string,
  week: VacationWeek,
  holidays: ReadonlyMap<string, HolidayKey>,
): { offDay: boolean; holiday?: HolidayKey } {
  const dow = weekday(date);
  const holiday = holidays.get(date);
  const offDay = dow === 0 || (dow === 6 && week !== "mon_sat") || holiday !== undefined;
  return holiday ? { offDay, holiday } : { offDay };
}
