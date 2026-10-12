// src/lib/fuel-audit/month-screen.ts — чистые решения двух экранов аудита топлива: окно списка
// месяцев (/fuel/audit) и шапка, «почему нет кнопок» и подпись закрытия экрана месяца
// (/fuel/audit/[month]). Без клиентов Supabase и без сессии: страницы подают сюда уже
// прочитанное, а решение проверяется тестами (спек 2026-10-11, § 4.2, § 4.3).
import { monthRange, type MonthKey, type MonthStatusKind, type MonthSummary } from "./month";
import { shiftMonth } from "./odometer-journal";

/** Сколько месяцев список показывает за раз; «Раньше» подгружает следующие. */
export const LIST_WINDOW = 12;

export type ListWindow = {
  /** Месяцы окна, от новых к старым. */
  window: MonthKey[];
  /** Месяц для ссылки «Раньше» (`?before=`) или null — старше окна ничего нет. */
  more: MonthKey | null;
  /** Месяцы до начала аудита (свёрнутый список внизу) — только на последней странице. */
  preStart: MonthKey[];
};

/**
 * Окно списка месяцев.
 *   • Выписок нет (`first` null) — только месяцы, где уже есть находки (`findingMonths`).
 *   • Иначе — от начала аудита (или первой заправки) до текущего месяца, страницами по
 *     `size`; `before` — «покажи месяцы раньше этого».
 * `before` из адреса собирают и руками. Будущий месяц сводится к обычному списку; месяц на
 * нижней границе или раньше неё дал бы ПУСТОЙ экран без единой строки и без ссылки назад —
 * такой `before` тоже отбрасывается, и человек видит обычный список.
 */
export function listWindow(p: {
  first: MonthKey | null;
  start: MonthKey | null;
  before: MonthKey | null;
  currentMonth: MonthKey;
  findingMonths: readonly MonthKey[];
  size?: number;
}): ListWindow {
  const size = p.size ?? LIST_WINDOW;
  if (p.first === null) {
    return { window: [...new Set(p.findingMonths)].sort().reverse().slice(0, size), more: null, preStart: [] };
  }
  const lo = p.start ?? p.first;
  const before = p.before !== null && p.before > lo && p.before <= p.currentMonth ? p.before : null;
  const top = before ? shiftMonth(before, -1) : p.currentMonth;
  const all = lo <= top ? monthRange(lo, top) : [];
  const window = all.slice(0, size);
  const more = all.length > size ? window[window.length - 1] : null;
  const preStart = more === null && p.start && p.first < p.start ? monthRange(p.first, shiftMonth(p.start, -1)) : [];
  return { window, more, preStart };
}

/**
 * Почему кнопок нет вовсе — ключ строки на весь экран месяца или null (кнопки есть).
 * Сначала — есть ли у человека право записи вообще: тому, кто только смотрит, «выбери
 * локацию» ничего бы не дало. Затем — что мешает праву: «Все локации» или подписка.
 */
export function accessNoteKey(p: {
  canEdit: boolean;
  beforeStart: boolean;
  /** Право «Топливо: запись» без оглядки на «Все локации» и подписку. */
  hasEditRight: boolean;
  allScope: boolean;
  canWrite: boolean;
}): string | null {
  if (p.canEdit) return p.beforeStart ? "fuelMonthNoteBeforeStart" : null;
  if (!p.hasEditRight) return "fuelMonthNoteViewOnly";
  if (p.allScope) return "fuelMonthNoteAllLoc";
  // Право есть, а писать не даёт подписка: плашка подписки стоит сверху, здесь — следствие.
  if (!p.canWrite) return "fuelMonthNoteBilling";
  return "fuelMonthNoteViewOnly";
}

/** Почему в шагах 1 и 3 нет пометок, хотя право есть: месяц ещё идёт или закрыт. */
export function markNoteKey(p: { canEdit: boolean; beforeStart: boolean; status: MonthStatusKind }): string | null {
  if (!p.canEdit || p.beforeStart) return null;
  if (p.status === "running") return "fuelMonthNoteRunning";
  if (p.status === "closed") return "fuelMonthNoteClosed";
  return null;
}

/**
 * Полоса «сделано N из M» в шапке месяца. Всего единиц — решённые и оставшиеся вместе: шаг
 * берётся по большему из «осталось» и «строк на экране», чтобы сделанное не превышало всего.
 */
export function monthProgress(p: {
  reconcile: boolean;
  summary: Pick<MonthSummary, "step2" | "step3" | "step4" | "left">;
  /** Группы привязки на экране: открытые и решённые. */
  binding: number;
  /** Машины месяца. */
  vehicles: number;
  /** Находки шага 4 на экране: открытые и решённые (без подсказок `info`). */
  findings: number;
}): { total: number; done: number; percent: number } {
  const total =
    (p.reconcile ? 2 : 0) +
    Math.max(p.summary.step2, p.binding) +
    Math.max(p.summary.step3, p.vehicles) +
    Math.max(p.summary.step4, p.findings);
  const done = Math.max(0, total - p.summary.left);
  const percent = total > 0 ? Math.round((done / total) * 100) : p.summary.left === 0 ? 100 : 0;
  return { total, done, percent };
}

/**
 * Подпись у «Закрыть месяц»: можно ли закрыть и каким ключом объяснить, если нельзя.
 * `withCount` — в ключ подставляется «осталось N».
 */
export function closeHint(summary: Pick<MonthSummary, "left" | "waitingInvoice">): { closable: boolean; key: string; withCount: boolean } {
  const closable = summary.left === 0 && !summary.waitingInvoice;
  if (closable) return { closable, key: "fuelMonthCloseReady", withCount: false };
  if (summary.left > 0) return { closable, key: summary.waitingInvoice ? "fuelMonthCloseLeftInvoice" : "fuelMonthCloseLeft", withCount: true };
  return { closable, key: "fuelMonthCloseInvoice", withCount: false };
}

/**
 * Строка шага 4 про «пробег к норме» (K, с 12.10 считается за месяц). K пересчитывается
 * только для текущего и предыдущего месяца и только пока месяц не закрыт: вне этого окна
 * «находок по пробегу нет» значит «не считалось», и экран обязан это сказать, а не выглядеть
 * зелёным (прогулка 12.10, п. 5). В окне — как считается и почему машины может не быть.
 * Месяц до начала аудита — без строки.
 */
export function kmNoteKey(p: { month: MonthKey; today: string; status: MonthStatusKind }): string | null {
  if (p.status === "before_start") return null;
  const current = p.today.slice(0, 7);
  const inWindow = p.month === current || p.month === shiftMonth(current, -1);
  return inWindow && p.status !== "closed" ? "fuelMonthKmNote" : "fuelMonthKmFrozen";
}
