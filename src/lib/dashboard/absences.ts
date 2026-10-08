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
  /**
   * «Все локации»: праздник не во всех депо графика — в каких он (как у
   * «Свободных машин по дням»). Нет поля — праздник общий (или его нет).
   */
  holidayOrgs?: string[];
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
 *
 * «Все локации» (`holidaysByOrg`): праздник — по земле депо человека. Депо
 * графика — депо людей в штате на сегодня (`staffDepots`); праздник во всех них —
 * обычный нерабочий день, в части — день рабочий, но с праздником и перечнем депо.
 * Числа праздник не меняет — как и в одной локации.
 */
export function dailyAbsences(
  rows: AbsenceRow[],
  employees: { id: string; archived_on: string | null; orgId?: string }[],
  today: string,
  opts: {
    days?: number;
    week: VacationWeek;
    holidays: ReadonlyMap<string, HolidayKey>;
    /** «Все локации»: праздники каждого депо; задано — `holidays` не читается. */
    holidaysByOrg?: ReadonlyMap<string, ReadonlyMap<string, HolidayKey>>;
  },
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

  const byOrg = opts.holidaysByOrg;
  const orgs = byOrg ? staffDepots(employees, today, byOrg) : [];
  const days = dates.map((date, i): AbsenceDay => {
    const count = { vacation: 0, sick: 0, other: 0 };
    for (const b of perDay[i].values()) count[b] += 1;
    const off = byOrg ? offDayAcrossDepots(date, opts.week, byOrg, orgs) : offDayOf(date, opts.week, opts.holidays);
    return { date, ...count, ...off };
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

const NO_HOLIDAYS: ReadonlyMap<string, HolidayKey> = new Map();

/**
 * «Все локации»: нерабочий ли день по праздникам нескольких депо (`orgs`). Праздник
 * во всех них (или ни в одном) — как в одной локации; в части — день остаётся
 * рабочим по неделе, а праздник назван с перечнем депо (`holidayOrgs`, в порядке
 * `orgs`). Ключ подписи — первого депо с праздником. Одно правило на «Отсутствуют
 * по дням» и «Свободные машины по дням».
 */
export function offDayAcrossDepots(
  date: string,
  week: VacationWeek,
  byOrg: ReadonlyMap<string, ReadonlyMap<string, HolidayKey>>,
  orgs: readonly string[],
): { offDay: boolean; holiday?: HolidayKey; holidayOrgs?: string[] } {
  const hit = orgs.filter((o) => byOrg.get(o)?.has(date));
  const key = hit.length ? byOrg.get(hit[0])!.get(date)! : undefined;
  if (!key || hit.length === orgs.length) return offDayOf(date, week, key ? new Map([[date, key]]) : NO_HOLIDAYS);
  return { ...offDayOf(date, week, NO_HOLIDAYS), holiday: key, holidayOrgs: hit };
}

/**
 * Депо, чьи праздники касаются графика людей: депо тех, кто в штате на `today`
 * (без архива или с архивом позже), в порядке карты. Людей нет — все депо карты.
 */
export function staffDepots(
  employees: readonly { archived_on: string | null; orgId?: string }[],
  today: string,
  byOrg: ReadonlyMap<string, unknown>,
): string[] {
  const inStaff = new Set(
    employees.flatMap((e) => (e.orgId && (e.archived_on === null || e.archived_on > today) ? [e.orgId] : [])),
  );
  const all = [...byOrg.keys()];
  const kept = all.filter((o) => inStaff.has(o));
  return kept.length ? kept : all;
}
