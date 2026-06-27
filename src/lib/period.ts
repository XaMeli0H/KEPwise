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
 * Inclusive ISO range for the period containing `todayIso`. `all` → null (unbounded).
 * - month   → 1st…last day of the current month
 * - quarter → 1st day of the current quarter … last day of its 3rd month
 * - year    → Jan 1 … Dec 31 of the current year
 */
export function periodRange(period: Period, todayIso: string): DateRange | null {
  if (period === "all") return null;
  const [y, m] = todayIso.split("-").map(Number); // m = 1..12

  if (period === "month") {
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
  }
  if (period === "year") {
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  // quarter
  const qStart = m - ((m - 1) % 3); // 1, 4, 7, 10
  const qEnd = qStart + 2;
  return { from: `${y}-${pad(qStart)}-01`, to: `${y}-${pad(qEnd)}-${pad(lastDay(y, qEnd))}` };
}
