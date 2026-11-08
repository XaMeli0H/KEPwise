// src/lib/personnel/absence-history.ts — лента отсутствий одного сотрудника.
//
// Отпуска и больничные лежат в разных таблицах и показывались порознь. Вопрос
// же у руководителя один: сколько человека не было и почему. Здесь они
// сводятся в общую ленту и в итоги по годам.
//
// Итоги режут период по границе года — ровно как расчёт остатка отпуска
// (`vacationDaysUsed`). Иначе цифра «за 2026-й» в истории расходилась бы с
// цифрой в карточке, и верить было бы нечему.
import { leaveDays, vacationDays, type VacationWeek } from "@/lib/scheduling/vacation";

export type AbsenceKind = "vacation" | "unpaid" | "parental" | "other" | "sick";

export interface Absence {
  id: string;
  kind: AbsenceKind;
  starts_on: string;
  /** null — больничный ещё не закрыт. */
  ends_on: string | null;
  /** null у незакрытого больничного: длительность пока неизвестна. */
  days: number | null;
}

interface LeaveRow {
  id: string;
  leave_type: string;
  starts_on: string;
  ends_on: string;
}

interface SickRow {
  id: string;
  starts_on: string;
  ends_on: string | null;
}

const KINDS: AbsenceKind[] = ["vacation", "unpaid", "parental", "other", "sick"];

export function leaveKind(type: string): AbsenceKind {
  return type === "unpaid" || type === "other" || type === "parental" ? type : "vacation";
}

/** Общая лента: свежее сверху. */
export function absenceHistory(leaves: LeaveRow[], sickLeaves: SickRow[], week?: VacationWeek, holidays?: ReadonlySet<string>): Absence[] {
  const out: Absence[] = [
    ...leaves.map((l) => ({
      id: l.id,
      kind: leaveKind(l.leave_type),
      starts_on: l.starts_on,
      ends_on: l.ends_on,
      // Отпуск и отсутствия — в буднях (12.09); больничный ниже — календарные.
      days: vacationDays(l.starts_on, l.ends_on, week, holidays),
    })),
    ...sickLeaves.map((s) => ({
      id: s.id,
      kind: "sick" as const,
      starts_on: s.starts_on,
      ends_on: s.ends_on,
      days: s.ends_on ? leaveDays(s.starts_on, s.ends_on) : null,
    })),
  ];
  // ISO-строки сравниваются лексикографически корректно.
  return out.sort((a, b) => (a.starts_on < b.starts_on ? 1 : a.starts_on > b.starts_on ? -1 : 0));
}

export interface AbsenceYear {
  year: number;
  vacation: number;
  unpaid: number;
  parental: number;
  other: number;
  sick: number;
  total: number;
}

/** Сколько дней отсутствия попало именно в этот год. */
function daysInYear(a: Absence, year: number, week?: VacationWeek, holidays?: ReadonlySet<string>): number {
  if (!a.ends_on) return 0; // незакрытый больничный ещё не сосчитан
  const from = a.starts_on < `${year}-01-01` ? `${year}-01-01` : a.starts_on;
  const to = a.ends_on > `${year}-12-31` ? `${year}-12-31` : a.ends_on;
  return a.kind === "sick" ? leaveDays(from, to) : vacationDays(from, to, week, holidays);
}

/** Итоги по годам, от свежего к старому. */
export function absenceYears(history: Absence[], week?: VacationWeek, holidays?: ReadonlySet<string>): AbsenceYear[] {
  const years = new Set<number>();
  for (const a of history) {
    years.add(Number(a.starts_on.slice(0, 4)));
    if (a.ends_on) years.add(Number(a.ends_on.slice(0, 4)));
  }
  return [...years]
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => b - a)
    .map((year) => {
      const row: AbsenceYear = { year, vacation: 0, unpaid: 0, parental: 0, other: 0, sick: 0, total: 0 };
      for (const a of history) row[a.kind] += daysInYear(a, year, week, holidays);
      row.total = KINDS.reduce((sum, k) => sum + row[k], 0);
      return row;
    });
}
