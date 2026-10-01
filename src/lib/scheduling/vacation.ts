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
export function workdaysInclusive(
  fromIso: string,
  toIso: string,
  week: VacationWeek = "mon_fri",
  /** Праздники земли (148): ISO-даты, которые из отпуска не списываются (§ 3 BUrlG). */
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  let n = 0;
  for (let t = from; t <= to; t += 86_400_000) {
    const d = new Date(t);
    const dow = d.getUTCDay(); // 0 = вс, 6 = сб
    if (dow === 0) continue;
    if (dow === 6 && week !== "mon_sat") continue;
    if (holidays?.has(d.toISOString().slice(0, 10))) continue;
    n++;
  }
  return n;
}

/**
 * Последний рабочий день компании строго ДО `dateIso`: те же правила, что у
 * списания отпуска — воскресенье выходной, суббота рабочая только при `mon_sat`,
 * праздники земли пропускаются. Конец практики перед договором с понедельника —
 * пятница, а не воскресенье (решение владельца 01.10: практика 14.09–25.09,
 * договор с пн 28.09). Дальше месяца назад не ищет; кривая дата — null.
 */
export function lastWorkdayBefore(
  dateIso: string,
  week: VacationWeek = "mon_fri",
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
  const start = Date.parse(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== dateIso) return null;
  for (let i = 1; i <= 31; i++) {
    const d = new Date(start - i * 86_400_000);
    const dow = d.getUTCDay();
    if (dow === 0) continue;
    if (dow === 6 && week !== "mon_sat") continue;
    const iso = d.toISOString().slice(0, 10);
    if (holidays?.has(iso)) continue;
    return iso;
  }
  return null;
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
  opts?: { countStatuses?: LeaveStatus[]; week?: VacationWeek; holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown> },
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
    used += workdaysInclusive(start, end, opts?.week, opts?.holidays);
  }
  return used;
}

/**
 * Дни отпуска года `year`, приходящиеся на даты не раньше `fromIso` (включительно).
 * Нужен якорю «осталось на дату»: отпуск до даты якоря уже учтён во вписанной
 * цифре, списывается только то, что от неё и позже.
 */
export function usedSince(
  leaves: VacationLeaveLite[],
  year: number,
  fromIso: string,
  opts?: Pick<VacationOpts, "countStatuses" | "week" | "holidays">,
): number {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const from = fromIso > yearStart ? fromIso : yearStart;
  if (from > yearEnd) return 0;
  let used = 0;
  for (const l of leaves) {
    if (l.leave_type !== "vacation") continue;
    if (opts?.countStatuses && l.status && !opts.countStatuses.includes(l.status)) continue;
    const start = l.starts_on < from ? from : l.starts_on;
    const end = l.ends_on > yearEnd ? yearEnd : l.ends_on;
    if (start > end) continue;
    used += workdaysInclusive(start, end, opts?.week, opts?.holidays);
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

/** Дробь дня по § 5 Abs. 2 BUrlG: от половины — вверх до целого, меньше половины остаётся как есть. */
export function roundBUrlG(days: number): number {
  const whole = Math.floor(days);
  const frac = days - whole;
  if (frac >= 0.5 - 1e-9) return whole + 1;
  return Math.round(days * 100) / 100;
}

/** Последний день месяца ISO-даты (для «ушёл в конце месяца»). */
function isLastDayOfMonth(isoDate: string): boolean {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const d = Number(isoDate.slice(8, 10));
  return d === new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Последний день Wartezeit (§ 4 BUrlG) — ВКЛЮЧИТЕЛЬНО, как `employed_until`.
 *
 * Срок по §§ 187 II, 188 II BGB: первый рабочий день идёт в счёт, поэтому шесть
 * месяцев с 15.03 кончаются с истечением 14.09, а с 01.03 — 31.08. Если в
 * последнем месяце нужного числа нет (с 31.03 — «31.09»), срок кончается
 * последним днём этого месяца (§ 188 III): 30.09. Без этого 31-е переполняло
 * месяц (31.03 + 6 → 01.10), а сравнение «дата исключительно ≤ дата
 * включительно» отнимало у ушедшего последним днём полугодия половину отпуска.
 */
export function waitingPeriodLastDay(sinceIso: string, months = 6): string {
  const y = Number(sinceIso.slice(0, 4));
  const m = Number(sinceIso.slice(5, 7));
  const d = Number(sinceIso.slice(8, 10));
  const targetMonthIdx = m - 1 + months; // 0-based, может выйти за год
  const lastOfTarget = new Date(Date.UTC(y, targetMonthIdx + 1, 0)).getUTCDate();
  if (d > lastOfTarget) {
    // § 188 III: соответствующего числа нет — конец месяца.
    return new Date(Date.UTC(y, targetMonthIdx, lastOfTarget)).toISOString().slice(0, 10);
  }
  // § 188 II: день, предшествующий дню с тем же числом.
  return new Date(Date.UTC(y, targetMonthIdx, d - 1)).toISOString().slice(0, 10);
}

/**
 * Годовой лимит по BUrlG — так его считает DATEV (решение владельца 14.09.2026):
 *  – год приёма: 1/12 за каждый ПОЛНЫЙ месяц занятости (§ 5 Abs. 1a). Месяц
 *    приёма идёт в счёт, только если контракт начался 1-го числа; пришёл
 *    15 марта — считаются апрель…декабрь;
 *  – год ухода: уход в первом полугодии — 1/12 за полный месяц (§ 5 Abs. 1c);
 *    уход до конца Wartezeit (шесть месяцев, § 4) — тоже двенадцатые (1b);
 *    уход во втором полугодии после Wartezeit — полный годовой отпуск;
 *  – дробь: от половины дня — вверх до целого, меньше половины остаётся
 *    (§ 5 Abs. 2, `roundBUrlG`).
 * До этого месяц приёма считался целиком и дробь округлялась «как в школе» —
 * пришедший 20-го получал лишний месяц.
 *
 * `opts.contractSince` перебивает `employedSince`: стажировочные недели отпуска
 * не дают, иначе лишние дни всплывут при увольнении, когда их надо выплачивать.
 * `opts.prorated === false` выключает только пропорцию года приёма (полный
 * лимит с первого дня — так договорились с человеком); правило года ухода
 * остаётся: это закон, а не настройка.
 */
export function proratedEntitlement(
  entitlement: number | null,
  employedSince: string | null | undefined,
  year: number,
  opts?: { prorated?: boolean; contractSince?: string | null; employedUntil?: string | null },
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
  const until = opts?.employedUntil && /^\d{4}-\d{2}-\d{2}$/.test(opts.employedUntil) ? opts.employedUntil : null;

  // Полные месяцы года, за которые начисляется отпуск: с firstMonth по lastMonth.
  let firstMonth = 1;
  let lastMonth = 12;
  let twelfths = true; // false = полный годовой отпуск без пропорции

  if (since) {
    const startYear = Number(since.slice(0, 4));
    if (!Number.isFinite(startYear)) return entitlement;
    if (year < startYear) return 0; // ещё не работал по контракту — не начислено ничего
    if (year === startYear && opts?.prorated !== false) {
      const startMonth = Number(since.slice(5, 7));
      const startDay = Number(since.slice(8, 10));
      firstMonth = startDay === 1 ? startMonth : startMonth + 1; // полный месяц — только с 1-го
    }
  }

  if (until) {
    const untilYear = Number(until.slice(0, 4));
    if (Number.isFinite(untilYear)) {
      if (year > untilYear) return 0; // после ухода не начисляется
      if (year === untilYear) {
        const untilMonth = Number(until.slice(5, 7));
        const waitingDone = since ? waitingPeriodLastDay(since) <= until : true;
        if (untilMonth <= 6 || !waitingDone) {
          // Двенадцатые за полные месяцы до ухода: ушёл 15-го — этот месяц не полный.
          lastMonth = isLastDayOfMonth(until) ? untilMonth : untilMonth - 1;
        } else {
          twelfths = false; // второе полугодие после Wartezeit — полный отпуск
        }
      }
    }
  }

  if (!twelfths) return entitlement;
  const months = Math.max(0, lastMonth - firstMonth + 1);
  if (months >= 12) return entitlement;
  return roundBUrlG((entitlement * months) / 12);
}

export interface VacationOpts {
  countStatuses?: LeaveStatus[];
  /** Настройка компании (134): какие дни списываются. По умолчанию пн–пт. */
  week?: VacationWeek;
  /** Праздники земли локации (148): не списываются из отпуска. */
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>;
  employedSince?: string | null;
  /** Дата ухода: в год ухода лимит считается по § 5 BUrlG (двенадцатые или полный). */
  employedUntil?: string | null;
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

/**
 * Заявка отпуска по календарным годам: сколько дней списывается в каждом
 * (спек 01.10, «Подсказка оплачиваемого»). Отпуск 29.12–04.01 тратит остаток
 * двух разных лет, и сверять его целиком с остатком текущего года неверно.
 * Годы без списываемых дней не возвращаются; пустые или перевёрнутые даты — [].
 */
export function splitLeaveByYear(
  fromIso: string,
  toIso: string,
  week: VacationWeek = "mon_fri",
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): { year: number; days: number }[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso) || toIso < fromIso) return [];
  const out: { year: number; days: number }[] = [];
  for (let y = Number(fromIso.slice(0, 4)); y <= Number(toIso.slice(0, 4)); y++) {
    const start = fromIso > `${y}-01-01` ? fromIso : `${y}-01-01`;
    const end = toIso < `${y}-12-31` ? toIso : `${y}-12-31`;
    const days = workdaysInclusive(start, end, week, holidays);
    if (days > 0) out.push({ year: y, days });
  }
  return out;
}

/**
 * Оплачиваемые и неоплачиваемые дни заявки, разделённой по годам: дни года Y
 * сверяются с remaining(Y), дни Y+1 — с remaining(Y+1). Если перенос в Y+1
 * считается сам из остатка Y (`nextCarryLinked`), оплаченные дни Y этот
 * перенос уменьшают: remaining(Y+1) уже включает неизрасходованное Y.
 * Дни других лет и годов без известного остатка не делятся. null — делить нечего.
 */
export function splitPaidUnpaidByYear(
  parts: { year: number; days: number }[],
  balance: { year: number; remaining: number | null; next: number | null; nextCarryLinked: boolean },
): { paid: number; unpaid: number } | null {
  let paid = 0;
  let unpaid = 0;
  let judged = false;
  const cur = parts.find((p) => p.year === balance.year);
  let paidCur = 0;
  if (cur && balance.remaining != null) {
    const s = splitPaidUnpaid(cur.days, balance.remaining);
    if (s) {
      paidCur = s.paid;
      paid += s.paid;
      unpaid += s.unpaid;
      judged = true;
    }
  }
  const nxt = parts.find((p) => p.year === balance.year + 1);
  if (nxt && balance.next != null) {
    const next = balance.nextCarryLinked ? balance.next - paidCur : balance.next;
    const s = splitPaidUnpaid(nxt.days, next);
    if (s) {
      paid += s.paid;
      unpaid += s.unpaid;
      judged = true;
    }
  }
  return judged ? { paid, unpaid } : null;
}
