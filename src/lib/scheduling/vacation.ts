// src/lib/scheduling/vacation.ts
// Остаток годового отпуска. Чистая логика, без I/O. ISO-строки YYYY-MM-DD
// сравниваются лексикографически корректно.
import type { LeaveStatus, LeaveType, VacationWeek } from "@/types/database";

export type { VacationWeek };

export interface VacationLeaveLite {
  leave_type: LeaveType;
  status?: LeaveStatus;
  starts_on: string;
  ends_on: string;
}

/** Кол-во календарных дней между from и to включительно (0, если to < from). Больничные. */
export function leaveDays(fromIso: string, toIso: string): number {
  return daysInclusive(fromIso, toIso);
}

/**
 * Рабочие дни (пн–пт) между from и to включительно. Решение 12.09.2026: отпуск
 * считается только по будням — суббота и воскресенье и так выходные, списывать
 * их из отпуска значило воровать у человека два дня на каждую неделю.
 * Праздники не вычитаются: земли разные, а просили только про выходные.
 * Компании с рабочей субботой (договор в Werktage) включают в настройках
 * `mon_sat` (134) — тогда суббота тоже списывается.
 */
export function workdaysInclusive(fromIso: string, toIso: string, week: VacationWeek = "mon_fri"): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  let n = 0;
  for (let t = from; t <= to; t += 86_400_000) {
    const dow = new Date(t).getUTCDay(); // 0 = вс, 6 = сб
    if (dow === 0) continue;
    if (dow === 6 && week !== "mon_sat") continue;
    n++;
  }
  return n;
}

/** Дни отпуска = рабочие дни компании. Отдельное имя, чтобы больничные не перепутать с отпуском. */
export const vacationDays = workdaysInclusive;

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
  opts?: { countStatuses?: LeaveStatus[]; week?: VacationWeek },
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
    used += workdaysInclusive(start, end, opts?.week);
  }
  return used;
}

/**
 * С какой даты человеку начисляется отпуск. Дат в жизни две: «когда пришёл»
 * (первый день, включая стажировку) и «с какого дня отпуск» (начало рабочего
 * контракта). Стажировка в стаж не идёт, поэтому контракт, если он известен,
 * всегда важнее. Пока периодов занятости в базе нет, контракт не передают —
 * и всё считается по-старому, от `employed_since`.
 */
export function vacationBaseSince(
  employedSince: string | null | undefined,
  contractSince?: string | null,
): string | null | undefined {
  return contractSince ? contractSince : employedSince;
}

/**
 * Годовой лимит с учётом даты, с которой начисляется отпуск. За первый год
 * начисляется пропорционально: 1/12 лимита за каждый месяц с этого месяца по
 * декабрь (German pro-rata). До него — 0; в последующие годы — полный лимит.
 *
 * `opts.contractSince` перебивает `employedSince`: стажировочные недели отпуска
 * не дают, иначе лишние дни всплывут при увольнении, когда их надо выплачивать.
 */
export function proratedEntitlement(
  entitlement: number | null,
  employedSince: string | null | undefined,
  year: number,
  opts?: { prorated?: boolean; contractSince?: string | null },
): number | null {
  if (entitlement == null) return null;
  // Явный `null` — история занятости заведена, но рабочего контракта в ней ещё
  // нет. Начислять нечего: правило «расчёт со дня рабочего контракта» значит,
  // что во время стажировки отпуск не капает, иначе к концу практики повиснут
  // дни, которые при расставании придётся выплачивать деньгами.
  //
  // Отличается от `undefined` — там истории нет вовсе, и мы считаем по-старому.
  if (opts?.contractSince === null) return 0;
  const since = vacationBaseSince(employedSince, opts?.contractSince);
  if (!since) return entitlement;
  const startYear = Number(since.slice(0, 4));
  if (!Number.isFinite(startYear)) return entitlement;
  if (year < startYear) return 0; // ещё не работал по контракту — не начислено ничего
  if (year > startYear) return entitlement;
  // Пропорция выключена: полный годовой лимит с первого дня.
  if (opts?.prorated === false) return entitlement;
  const startMonth = Number(since.slice(5, 7)); // 1..12
  const months = Math.max(0, 13 - startMonth); // месяц начала..декабрь включительно
  return Math.round((entitlement * months) / 12);
}

export interface VacationOpts {
  countStatuses?: LeaveStatus[];
  /** Настройка компании (134): какие дни списываются. По умолчанию пн–пт. */
  week?: VacationWeek;
  employedSince?: string | null;
  /**
   * Начало первого рабочего контракта — три разных значения:
   *   дата        — база расчёта именно она, а не employedSince;
   *   `null`      — история заведена, контракта в ней НЕТ: начислено ноль;
   *   не передано — истории нет вовсе, считаем по-старому от даты приёма.
   */
  contractSince?: string | null;
  /** Служебная поправка. Её больше не вводят руками — см. adjustmentForBalance. */
  adjustment?: number | null;
  /** Год поправки (129): в другом году она не применяется; null — как раньше. */
  adjustmentYear?: number | null;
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
  const adjustment =
    opts?.adjustmentYear != null && opts.adjustmentYear !== year ? 0 : (opts?.adjustment ?? 0);
  return ent + adjustment - vacationDaysUsed(leaves, year, opts);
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
