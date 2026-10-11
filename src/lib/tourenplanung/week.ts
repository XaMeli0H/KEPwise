// src/lib/tourenplanung/week.ts — неделя плана туров: понедельник, дни,
// номер недели. Чистые функции над ISO-датами YYYY-MM-DD (сравниваются
// лексикографически, арифметика в UTC, чтобы летнее время не сдвигало день).
import type { VacationWeek } from "@/types/database";

const DAY_MS = 86_400_000;

export function addDays(iso: string, n: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return new Date(t + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = вс … 6 = сб. */
export function weekday(iso: string): number {
  return new Date(Date.parse(`${iso}T00:00:00Z`)).getUTCDay();
}

/** Понедельник недели, в которой лежит день. */
export function mondayOf(iso: string): string {
  const dow = weekday(iso);
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
}

/**
 * Рабочие дни недели: пн–пт, или пн–сб у компании с рабочей субботой (134).
 * Воскресенья в плане нет никогда.
 */
export function weekDays(monday: string, week: VacationWeek = "mon_fri"): string[] {
  const n = week === "mon_sat" ? 6 : 5;
  return Array.from({ length: n }, (_, i) => addDays(monday, i));
}

/** Номер недели по ISO 8601 (KW). */
export function isoWeekNumber(iso: string): number {
  const d = new Date(Date.parse(`${iso}T00:00:00Z`));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
}

/**
 * Метка недели для имени файла: «KW 40 2026». Год — ISO-недели (год её
 * четверга), а не календарный: понедельник 29.12.2025 стоит в KW 1 2026, и
 * «KW 1 2025» отправил бы человека на год назад.
 */
export function weekFileLabel(iso: string): string {
  const d = new Date(Date.parse(`${iso}T00:00:00Z`));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return `KW ${isoWeekNumber(iso)} ${d.getUTCFullYear()}`;
}

/**
 * Неделя «по умолчанию»: та, в которой лежит сегодня, а если рабочие дни уже
 * прошли (воскресенье; суббота у компании без рабочей субботы) — следующая:
 * в выходные диспетчер планирует понедельник, а не смотрит на прошедшее.
 */
export function defaultWeek(today: string, week: VacationWeek = "mon_fri"): string {
  const monday = mondayOf(today);
  const days = weekDays(monday, week);
  return today > days[days.length - 1] ? addDays(monday, 7) : monday;
}

/** `week=` из адреса: любая дата приводится к понедельнику; мусор — к неделе по умолчанию. */
export function resolveWeek(param: string | undefined, today: string, week: VacationWeek = "mon_fri"): string {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !Number.isNaN(Date.parse(`${param}T00:00:00Z`))) {
    return mondayOf(param);
  }
  return defaultWeek(today, week);
}

/** `date=` из адреса: день внутри недели, иначе сегодняшний день недели или понедельник. */
export function resolveDay(param: string | undefined, days: string[], today: string): string {
  if (param && days.includes(param)) return param;
  if (days.includes(today)) return today;
  return days[0];
}

/**
 * `date=` вкладки «День»: любая существующая календарная дата 2000–2100 годов
 * (суббота и воскресенье тоже), иначе сегодня. Строже `resolveWeek`: 31 февраля не
 * «переезжает» в март, а считается мусором.
 */
export function resolveCalendarDay(param: string | undefined, today: string): string {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param)) {
    const t = Date.parse(`${param}T00:00:00Z`);
    // Год вне 2000–2100 — тоже мусор: `0000-01-01` и `9999-12-31` круглятся без потерь, но дальше ломают расчёт.
    const year = Number(param.slice(0, 4));
    if (!Number.isNaN(t) && year >= 2000 && year <= 2100 && new Date(t).toISOString().slice(0, 10) === param) return param;
  }
  return today;
}

/** Семь календарных дней недели, пн–вс: «День» и месячный лист не зависят от рабочей недели фирмы. */
export function calendarWeek(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
