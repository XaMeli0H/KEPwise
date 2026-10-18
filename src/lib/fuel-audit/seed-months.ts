// src/lib/fuel-audit/seed-months.ts — раскладка месяцев сида и демо по состояниям аудита (спек § 6).
//
// Чистая арифметика дат без клиентов базы: «сегодня» приходит параметром (дата в поясе фирмы).
// Сид (scripts/seed-fuel-months.ts) и демо (src/lib/demo/seed-fuel.ts) кладут данные по этой
// раскладке; тест рядом сверяет её с `monthStatus`, чтобы раскладка не разошлась с правилами.
import { addDays } from "./period";
import type { MonthKey } from "./month";

const pad = (n: number) => String(n).padStart(2, "0");

/** Месяц, сдвинутый на `n` (отрицательное — назад); переход через год. */
export function addMonths(month: MonthKey, n: number): MonthKey {
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/** Месяц «сегодня» (идёт сейчас). */
export function currentMonth(today: string): MonthKey {
  return today.slice(0, 7);
}

/** Последний завершённый месяц: предыдущий к месяцу «сегодня». */
export function lastFinishedMonth(today: string): MonthKey {
  return addMonths(currentMonth(today), -1);
}

/** Какое состояние месяца сид обязан получить (имена — как у `MonthStatusKind`, кроме `running`). */
export type SeedMonthPlan =
  | "before_start" | "closed" | "reopened" | "ready" | "empty" | "in_work" | "waiting_invoice";

/**
 * Месяцы KEP Pilot от старых к новым, `back` — на сколько месяцев назад от «сегодня».
 * Месяц «сегодня» (back 0) — «Идёт месяц» (running), его состояние даёт календарь, не данные.
 */
export const PILOT_MONTH_PLAN: readonly { back: number; plan: SeedMonthPlan }[] = [
  { back: 8, plan: "before_start" },
  { back: 7, plan: "before_start" },
  { back: 6, plan: "closed" },
  { back: 5, plan: "reopened" },
  { back: 4, plan: "ready" },
  { back: 3, plan: "empty" },
  { back: 2, plan: "in_work" },
  { back: 1, plan: "waiting_invoice" },
];

/**
 * Принятое расхождение первой половины месяца «в работе»: `net_diff` снимка в событии
 * `half_accepted` — наши строки минус счёт. Счёт сида больше строк на 2,10 €, значит −2,10.
 * Одно число на счёт и на снимок: разойдутся на цент — принятие «погаснет» (`monthSummary`).
 */
export const ACCEPTED_HALF_DIFF = -2.1;

/**
 * Люди сида для прогона топлива (спек § 7): основной прогон идёт под обычным сотрудником.
 *   • сотрудник ДЕПО с «Топливо: запись», который не состоит в головной фирме, — данные топлива
 *     лежат в голове, и на нём видно, что депо считает то же самое;
 *   • человек только с просмотром в фирме без единой выписки — пустые состояния без кнопок.
 */
export const FUEL_PEOPLE: readonly { email: string; name: string; org: string; depot: boolean; fuel: "edit" | "view" }[] = [
  { email: "dora@kepwise.local", name: "Dora Depot", org: "Depot Süd", depot: true, fuel: "edit" },
  { email: "vera@kepwise.local", name: "Vera View", org: "Demo Nord", depot: false, fuel: "view" },
];

/** Месяц начала аудита в сиде пилота: первый «закрытый». Всё раньше — «до начала аудита». */
export function pilotAuditStart(today: string): MonthKey {
  return addMonths(currentMonth(today), -6);
}

export type SeedMonth = { month: MonthKey; back: number; plan: SeedMonthPlan };

export function pilotMonths(today: string): SeedMonth[] {
  const cur = currentMonth(today);
  return PILOT_MONTH_PLAN.map(({ back, plan }) => ({ month: addMonths(cur, -back), back, plan }));
}

/**
 * Демо: какой месяц — начало аудита и какие закрыть. `fullyInvoiced` — месяцы, у которых
 * обе половины закрыты счётом. Начало — самый ранний такой месяц; закрываются все от него
 * до месяца ПЕРЕД последним завершённым (последний остаётся «в работе»). Месяцы раньше
 * начала — «до начала аудита».
 */
export function demoMonthPlan(
  today: string,
  fullyInvoiced: readonly MonthKey[],
): { auditStart: MonthKey | null; closed: MonthKey[] } {
  const sorted = [...new Set(fullyInvoiced)].sort();
  if (sorted.length === 0) return { auditStart: null, closed: [] };
  const auditStart = sorted[0];
  const last = lastFinishedMonth(today);
  return { auditStart, closed: sorted.filter((m) => m >= auditStart && m < last) };
}

/** День недели ISO: 1 — понедельник … 7 — воскресенье. */
function isoWeekday(day: string): number {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/**
 * Будний день внутри половины: от желаемого вперёд; если до конца половины будней нет —
 * назад. Заправки сида кладутся только в будни, чтобы правила «выходной» и «праздник» не
 * сыпали находками в месяцы, которые должны быть чистыми.
 */
export function weekdayWithin(from: string, to: string, want: string): string {
  for (let d = want; d <= to; d = addDays(d, 1)) if (isoWeekday(d) <= 5) return d;
  for (let d = want < to ? want : to; d >= from; d = addDays(d, -1)) if (isoWeekday(d) <= 5) return d;
  return want;
}
