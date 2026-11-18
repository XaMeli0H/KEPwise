// src/lib/fuel-audit/month-bell.ts — строка колокольчика про незакрытые месяцы топлива (спек § 6).
// Чистая логика: ни базы, ни Date.now(). «Сегодня» — календарный день в поясе фирмы (`todayIn`).
import { monthHalves, type MonthKey } from "./month";
import { addDays } from "./period";

export type BellMonth = {
  month: MonthKey;
  /** Последнее событие месяца — `closed` (а не `reopened` и не пусто). */
  closed: boolean;
  /** В журнале счетов есть обе половины месяца. */
  hasBothInvoices: boolean;
  /** Дата счёта + 30 дней (срок возражения); без даты счёта — null. */
  deadline: string | null;
  /** В месяце есть хоть одна неаннулированная заправка или счёт. Пустой месяц закрывать нечего. */
  hasData: boolean;
};

export type BellLine = { count: number; firstMonth: MonthKey; tone: "info" | "warn" };

/** «Ждёт счёт» — лишь с 11-го дня после конца месяца: счёт Hoyer приходит не мгновенно. */
const INVOICE_GRACE_DAYS = 11;
/** Жёлтая строка за столько дней до конца срока возражения и всё время после него. */
const WARN_DAYS = 7;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Одна строка на фирму: сколько месяцев из окна не закрыто, самый ранний из них и тон.
 * Окно (три последних завершённых месяца от начала аудита) собирает вызывающий код.
 * Ничего не считается лишнего: числа N по всей истории здесь нет нарочно (§ 6).
 */
export function fuelBellLine(months: readonly BellMonth[], today: string, reconcile: boolean): BellLine | null {
  const open = months
    .filter((m) => m.hasData && !m.closed)
    // Месяц без обоих счетов при включённой сверке ещё «ждёт счёт» — не шумим до 11-го дня.
    .filter((m) => !reconcile || m.hasBothInvoices || today >= addDays(monthHalves(m.month)[1].to, INVOICE_GRACE_DAYS))
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  if (open.length === 0) return null;
  const warn = open.some((m) => {
    if (!m.deadline) return false;
    const left = daysBetween(today, m.deadline);
    // Нижней границы нет: после срока возражения месяц тем более требует решения. Раньше
    // на следующий день строка становилась «info», её можно было скрыть, и она уходила из
    // «Требует решения» ровно тогда, когда стала срочнее всего (17.11.2026).
    return left <= WARN_DAYS;
  });
  return { count: open.length, firstMonth: open[0].month, tone: warn ? "warn" : "info" };
}
