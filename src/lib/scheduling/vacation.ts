// src/lib/scheduling/vacation.ts
// Остаток годового отпуска. Чистая логика, без I/O. ISO-строки YYYY-MM-DD
// сравниваются лексикографически корректно.
import type { LeaveStatus, LeaveType } from "@/types/database";

export interface VacationLeaveLite {
  leave_type: LeaveType;
  status?: LeaveStatus;
  starts_on: string;
  ends_on: string;
}

/** Кол-во календарных дней между from и to включительно (0, если to < from). */
function daysInclusive(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  return Math.round((to - from) / 86_400_000) + 1;
}

/**
 * Сумма дней отпуска (leave_type='vacation'), попадающих в год `year`.
 * Кросс-годовые отпуска обрезаются по границе года. По умолчанию учитываются
 * отпуска любого статуса (утверждения убраны); при необходимости можно
 * ограничить набором статусов через opts.countStatuses.
 */
export function vacationDaysUsed(
  leaves: VacationLeaveLite[],
  year: number,
  opts?: { countStatuses?: LeaveStatus[] },
): number {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  let used = 0;
  for (const l of leaves) {
    if (l.leave_type !== "vacation") continue;
    if (opts?.countStatuses && l.status && !opts.countStatuses.includes(l.status)) continue;
    const start = l.starts_on < yearStart ? yearStart : l.starts_on;
    const end = l.ends_on > yearEnd ? yearEnd : l.ends_on;
    if (start > end) continue; // нет пересечения с этим годом
    used += daysInclusive(start, end);
  }
  return used;
}

/**
 * Годовой лимит с учётом даты приёма «работает с». За год приёма начисляется
 * пропорционально: 1/12 лимита за каждый месяц с месяца приёма по декабрь
 * (German pro-rata). До года приёма — 0; в последующие годы — полный лимит.
 */
export function proratedEntitlement(
  entitlement: number | null,
  employedSince: string | null | undefined,
  year: number,
): number | null {
  if (entitlement == null) return null;
  if (!employedSince) return entitlement;
  const hireYear = Number(employedSince.slice(0, 4));
  if (!Number.isFinite(hireYear)) return entitlement;
  if (year < hireYear) return 0;
  if (year > hireYear) return entitlement;
  const hireMonth = Number(employedSince.slice(5, 7)); // 1..12
  const months = Math.max(0, 13 - hireMonth); // месяц приёма..декабрь включительно
  return Math.round((entitlement * months) / 12);
}

/**
 * Остаток отпуска = (пропорциональный) лимит + ручная корректировка − использовано.
 * `adjustment` — «костыль» для импорта/переноса: у каждого сотрудника свой фактический
 * остаток на старте, который система не знает (прошлые отпуска не заведены). Может быть
 * отрицательным (уже отгулял) или положительным (перенос с прошлого года).
 * null, если лимит не задан.
 */
export function remainingVacation(
  entitlement: number | null,
  leaves: VacationLeaveLite[],
  year: number,
  opts?: { countStatuses?: LeaveStatus[]; employedSince?: string | null; adjustment?: number | null },
): number | null {
  const ent = proratedEntitlement(entitlement, opts?.employedSince, year);
  if (ent == null) return null;
  return ent + (opts?.adjustment ?? 0) - vacationDaysUsed(leaves, year, opts);
}
