// src/lib/period.ts — pure date-range helper for the "data horizon" filters.
// No I/O; `todayIso` (YYYY-MM-DD) is passed in for testability.

export type Period = "month" | "quarter" | "year" | "all";
export const PERIODS: readonly Period[] = ["month", "quarter", "year", "all"];
export const DEFAULT_PERIOD: Period = "year";

export function isPeriod(v: string | undefined | null): v is Period {
  return v === "month" || v === "quarter" || v === "year" || v === "all";
}

export type DateRange = { from: string; to: string };

/** Короткая локализованная подпись месяца из "YYYY-MM" → напр. "июл. 26". */
export function monthLabel(ym: string, locale: string): string {
  const d = new Date(`${ym}-01T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ym;
  return d.toLocaleDateString(locale, { month: "short", year: "2-digit" });
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m1: number) => new Date(Date.UTC(y, m1, 0)).getUTCDate(); // m1 = 1..12

/**
 * Скользящее окно, заканчивающееся текущим месяцем (`todayIso`). `all` → null.
 * - month   → последний 1 месяц (текущий)
 * - quarter → последние 3 месяца
 * - year    → последние 12 месяцев
 * Привязано к границам месяца, так что год всегда = 12 столбцов независимо от
 * того, какой сейчас месяц (раньше «год» = календарный год → в июне выходило полгода).
 */
export function periodRange(period: Period, todayIso: string): DateRange | null {
  if (period === "all") return null;
  const [y, m] = todayIso.split("-").map(Number); // m = 1..12
  const span = period === "month" ? 1 : period === "quarter" ? 3 : 12;
  const startIdx = y * 12 + (m - 1) - (span - 1); // индекс первого месяца окна
  const fy = Math.floor(startIdx / 12);
  const fm = (startIdx % 12) + 1;
  return {
    from: `${fy}-${pad(fm)}-01`,
    to: `${y}-${pad(m)}-${pad(lastDay(y, m))}`,
  };
}
