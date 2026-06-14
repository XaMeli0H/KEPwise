// src/lib/scheduling/absence.ts
export type AbsenceStatus = "green" | "yellow" | "red";

export const ABSENCE_YELLOW = 2; // 2-3 absent → caution
export const ABSENCE_RED = 4; // 4+ absent → critical

export interface AbsencePeriod {
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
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
