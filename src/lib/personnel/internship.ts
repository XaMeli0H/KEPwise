// src/lib/personnel/internship.ts — стажировка как две даты.
//
// Решение 12.09.2026: периоды занятости (113) и журнал событий (концепт 12.09)
// убраны. У человека две даты: начало практики и начало рабочего контракта.
// Стажировка не идёт ни в стаж, ни в отпуск — обе величины считаются только
// от контракта. Без I/O: те же правила нужны карточке, списку и напоминаниям.

export interface InternshipDates {
  internship_started_on: string | null;
  /** Начало рабочего контракта; пусто — контракта ещё нет. */
  employed_since: string | null;
  employed_until?: string | null;
  archived_at?: string | null;
}

/**
 * «Стажёр сейчас»: практика началась, а контракт ещё не начался.
 *
 * Контракт с датой в будущем — ещё стажёр: оформили, но день не настал.
 * Ушедший (`employed_until` в прошлом) или архивный — не стажёр: метка в
 * списке говорит о том, кто человек сегодня, а не кем был.
 * Даты YYYY-MM-DD сравниваются лексикографически — совпадает с календарём.
 */
export function isIntern(e: InternshipDates, today: string): boolean {
  if (!e.internship_started_on) return false;
  if (e.archived_at) return false;
  if (e.employed_until && e.employed_until < today) return false;
  if (e.internship_started_on > today) return false;
  return !e.employed_since || e.employed_since > today;
}

/**
 * База расчёта отпуска — три ответа, и путать их нельзя (см. vacation.ts):
 *   дата       — контракт есть, считаем от него;
 *   `null`     — практика есть, контракта нет: начислять нечего;
 *   `undefined`— ни того ни другого (импорт без дат): как раньше, полный лимит.
 */
export function vacationBase(e: InternshipDates): string | null | undefined {
  if (e.employed_since) return e.employed_since;
  return e.internship_started_on ? null : undefined;
}

/** Полных лет между датой и сегодня; отрицательное или пустое — null. */
export function ageYears(birthDate: string | null | undefined, today: string): number | null {
  const d = diffYearsMonths(birthDate, today);
  return d ? d.years : null;
}

/**
 * Стаж от начала контракта: полные годы и месяцы. Контракт в будущем или
 * пустой — null, стаж не показываем.
 */
export function tenure(
  employedSince: string | null | undefined,
  today: string,
): { years: number; months: number } | null {
  return diffYearsMonths(employedSince, today);
}

function diffYearsMonths(
  fromIso: string | null | undefined,
  today: string,
): { years: number; months: number } | null {
  if (!fromIso || fromIso > today) return null;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  if (![fy, fm, fd, ty, tm, td].every(Number.isFinite)) return null;
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  if (months < 0) return null;
  return { years: Math.floor(months / 12), months: months % 12 };
}

/** Поздняя из двух дат — начало «окна новичка» для напоминаний по приёму. */
export function newcomerSince(e: InternshipDates): string | null {
  const dates = [e.internship_started_on, e.employed_since].filter((d): d is string => Boolean(d));
  if (!dates.length) return null;
  return dates.reduce((max, d) => (d > max ? d : max));
}
