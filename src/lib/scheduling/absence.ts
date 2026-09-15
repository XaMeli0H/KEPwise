// src/lib/scheduling/absence.ts
export type AbsenceStatus = "green" | "yellow" | "red";

export const ABSENCE_YELLOW = 2; // 2-3 absent → caution
export const ABSENCE_RED = 4; // 4+ absent → critical

export interface AbsencePeriod {
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
}

/**
 * Списывается ли этот день с отпуска. Решает настройка фирмы: воскресенье не
 * списывается никогда, суббота — только при «пн–сб» (134). Одно правило и для
 * расчёта баланса (`workdaysInclusive`), и для раскраски календаря: до 14.09
 * календарь красил все дни подряд, а баланс считал будни — на одном экране было
 * два ответа про один отпуск.
 */
export function dayCountsAsLeave(
  iso: string,
  week: "mon_fri" | "mon_sat" = "mon_fri",
  /** Праздники земли (148): праздник не списывается, как воскресенье. */
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): boolean {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = вс, 6 = сб
  if (Number.isNaN(dow)) return false;
  if (dow === 0) return false;
  if (holidays?.has(iso)) return false;
  if (dow === 6) return week === "mon_sat";
  return true;
}

export function dayAbsenceStatus(count: number): AbsenceStatus {
  if (count >= ABSENCE_RED) return "red";
  if (count >= ABSENCE_YELLOW) return "yellow";
  return "green";
}

// ISO YYYY-MM-DD strings compare correctly with <= / >=.
function spansDate(period: AbsencePeriod, date: string): boolean {
  return (
    period.starts_on <= date &&
    (period.ends_on === null || period.ends_on >= date)
  );
}

export function countAbsentOnDate(
  absences: AbsencePeriod[],
  date: string,
): number {
  const ids = new Set<string>();
  for (const a of absences) {
    if (spansDate(a, date)) ids.add(a.employee_id);
  }
  return ids.size;
}

export function absentEmployeesInRange(
  absences: AbsencePeriod[],
  from: string,
  to: string,
): Set<string> {
  const ids = new Set<string>();
  for (const a of absences) {
    const endsOk = a.ends_on === null || a.ends_on >= from;
    if (a.starts_on <= to && endsOk) ids.add(a.employee_id);
  }
  return ids;
}
