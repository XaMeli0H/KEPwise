/**
 * Пороги закона и календарь для проверок учёта рабочего времени (§ 6.3 спека).
 * Чистый модуль: без I/O. Параграфы — в подсказках проверок (checks.ts).
 */
import { monthBounds } from "@/lib/fleet-usage/calendar";
import { publicHolidays } from "@/lib/scheduling/holidays";
import { addDays, weekday } from "@/lib/tourenplanung/week";
import type { FederalState } from "@/types/database";

/** Минуты. */
export const LAW = {
  /** § 3 ArbZG: больше 10 ч в день нельзя. */
  maxDaily: 600,
  /** § 3 ArbZG: 8 ч в день (в среднем за 6 месяцев на Werktag). */
  regularDaily: 480,
  /** § 4 ArbZG: больше 6 ч — пауза не меньше 30 мин. */
  break6: { after: 360, min: 30 },
  /** § 4 ArbZG: больше 9 ч — пауза не меньше 45 мин. */
  break9: { after: 540, min: 45 },
  /** § 5 ArbZG: отдых между сменами не меньше 11 ч. */
  rest: 660,
  /** Отдых 10–11 ч — предупреждение (сокращение по § 5 Abs. 2 с компенсацией), меньше 10 ч — нарушение. */
  restWarn: 600,
  /** § 3 ArbZG: окно усреднения — 6 календарных месяцев. */
  avgMonths: 6,
  /** § 17 Abs. 1 MiLoG: записать не позже 7-го дня после рабочего дня. */
  recordDays: 7,
} as const;

/**
 * Werktage месяца для среднего § 3 ArbZG: пн–сб, без праздников земли (state null —
 * праздников не знаем), в пределах занятости, минус нейтральные дни (отпуск, болезнь).
 */
export function werktage(
  month: string,
  state: FederalState | null,
  range: { start: string | null; end: string | null },
  neutralDates: Set<string>,
): number {
  const { first, last } = monthBounds(month);
  const holidays = state ? publicHolidays(Number(month.slice(0, 4)), state) : null;
  const from = range.start && range.start > first ? range.start : first;
  const to = range.end && range.end < last ? range.end : last;
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (weekday(d) === 0) continue;
    if (holidays?.has(d)) continue;
    if (neutralDates.has(d)) continue;
    n++;
  }
  return n;
}

/**
 * Последний банковский день следующего месяца — предел выплаты по § 2 Abs. 1 MiLoG.
 * Банковский день: пн–пт, без праздников Hessen (Франкфурт, TARGET/Bundesbank) и без
 * 24.12 и 31.12 (банки закрыты).
 */
export function lastBankDayOfNextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const { first, last } = monthBounds(next);
  const holidays = publicHolidays(Number(next.slice(0, 4)), "HE");
  // Шаг назад — счётчиком. 07.10 в dev-сборке страница месяца один раз упала здесь с
  // «addDays is not defined» на форме `d = addDays(d, -1)` в заголовке цикла. Причина
  // не подтверждена: та же форма в werktage() собирается верно, скорее всего это был
  // устаревший кэш .next/dev. Счётчик оставлен — он ничем не хуже.
  for (let back = 0; ; back++) {
    const d = addDays(last, -back);
    if (d < first) break;
    const dow = weekday(d);
    if (dow === 0 || dow === 6) continue;
    if (holidays.has(d)) continue;
    if (d.endsWith("-12-24") || d.endsWith("-12-31")) continue;
    return d;
  }
  return last; // недостижимо: в месяце всегда есть будни
}
