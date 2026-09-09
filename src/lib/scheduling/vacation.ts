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
export function leaveDays(fromIso: string, toIso: string): number {
  return daysInclusive(fromIso, toIso);
}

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
  opts?: { prorated?: boolean },
): number | null {
  if (entitlement == null) return null;
  if (!employedSince) return entitlement;
  const hireYear = Number(employedSince.slice(0, 4));
  if (!Number.isFinite(hireYear)) return entitlement;
  if (year < hireYear) return 0; // ещё не работал — не начислено ничего
  if (year > hireYear) return entitlement;
  // Пропорция выключена: полный годовой лимит с первого рабочего дня.
  if (opts?.prorated === false) return entitlement;
  const hireMonth = Number(employedSince.slice(5, 7)); // 1..12
  const months = Math.max(0, 13 - hireMonth); // месяц приёма..декабрь включительно
  return Math.round((entitlement * months) / 12);
}

export interface VacationOpts {
  countStatuses?: LeaveStatus[];
  employedSince?: string | null;
  /** Служебная поправка. Её больше не вводят руками — см. adjustmentForBalance. */
  adjustment?: number | null;
  /** false = полный годовой лимит с первого дня, без пропорции за год приёма. */
  prorated?: boolean;
}

/**
 * Остаток отпуска = (пропорциональный) лимит + поправка − использовано.
 * `adjustment` закрывает разрыв между расчётом и жизнью: прошлые отпуска в
 * системе не заведены, переносы с прошлого года она не знает. Может быть
 * отрицательным (уже отгулял) или положительным (перенос).
 * null, если лимит не задан.
 */
export function remainingVacation(
  entitlement: number | null,
  leaves: VacationLeaveLite[],
  year: number,
  opts?: VacationOpts,
): number | null {
  const ent = proratedEntitlement(entitlement, opts?.employedSince, year, opts);
  if (ent == null) return null;
  return ent + (opts?.adjustment ?? 0) - vacationDaysUsed(leaves, year, opts);
}

/**
 * Обратная задача: человек вписал фактический остаток на сегодня — какой должна
 * быть поправка, чтобы система показывала именно эту цифру?
 *
 * Так поле в карточке спрашивает про то, что кадровик знает («у него осталось
 * 10 дней»), а не про дельту к невидимому расчёту («впишите +3»).
 */
export function adjustmentForBalance(
  balance: number,
  entitlement: number | null,
  leaves: VacationLeaveLite[],
  year: number,
  opts?: Omit<VacationOpts, "adjustment">,
): number {
  const computed = remainingVacation(entitlement, leaves, year, { ...opts, adjustment: 0 });
  if (computed == null) return 0; // лимит не задан — поправлять нечего
  return balance - computed;
}

/**
 * Как разложится новый отпуск, если дней просят больше, чем осталось: сколько
 * оплачивается, а сколько уходит за свой счёт (unbezahlter Urlaub).
 *
 * Ничего не запрещает — только считает. Решение остаётся за человеком: отпуск
 * за свой счёт законен, надо лишь не узнать об этом из расчётного листка.
 *
 * null, если предупреждать не о чем: лимит не задан или дней ноль.
 */
export function splitPaidUnpaid(
  days: number,
  remaining: number | null,
): { paid: number; unpaid: number } | null {
  if (remaining == null || days <= 0) return null;
  // Отрицательный остаток — уже отгуляно вперёд, оплачиваемых дней не осталось.
  const paid = Math.min(days, Math.max(0, remaining));
  return { paid, unpaid: days - paid };
}
