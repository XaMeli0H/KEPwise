// src/lib/complaints/stats.ts
// Агрегация жалоб по водителю за период. Чистая логика, без I/O.

import type { ComplaintKind, ComplaintStatus } from "@/types/database";
import { isClosed } from "./status";

export type KindComplaintStat = { kind: ComplaintKind; count: number; closed: number; value: number };

/** Разбивка по типу KEPwise (`kind`); «закрыто» — `isClosed(status)`, а не прежний internal_status. */
export function complaintStatsByKind(
  items: { kind: ComplaintKind; status: ComplaintStatus; value: number }[],
): KindComplaintStat[] {
  const map = new Map<ComplaintKind, KindComplaintStat>();
  for (const c of items) {
    const cur = map.get(c.kind) ?? { kind: c.kind, count: 0, closed: 0, value: 0 };
    cur.count += 1;
    if (isClosed(c.status)) cur.closed += 1;
    cur.value += Number(c.value) || 0;
    map.set(c.kind, cur);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.value - a.value);
}

export type DriverComplaintStat = {
  driverId: string | null;
  driverName: string;
  count: number;
  totalValue: number;
};

export function complaintStatsByDriver(
  items: { driver_id: string | null; driverName: string; value: number }[],
): DriverComplaintStat[] {
  const map = new Map<string, DriverComplaintStat>();
  for (const c of items) {
    const key = c.driver_id ?? "none";
    const cur =
      map.get(key) ?? { driverId: c.driver_id, driverName: c.driverName, count: 0, totalValue: 0 };
    cur.count += 1;
    cur.totalValue += Number(c.value) || 0;
    map.set(key, cur);
  }
  // Больше жалоб — выше; при равенстве больше сумма ущерба.
  return [...map.values()].sort((a, b) => b.count - a.count || b.totalValue - a.totalValue);
}

export type MonthlyComplaintStat = { month: string; count: number; totalValue: number };

/**
 * Помесячная агрегация жалоб (по occurred_on), хронологически (старые → новые).
 *
 * Пустые месяцы внутри диапазона — нулями, а не пропуском: иначе график и
 * таблица «Δ к прошлому месяцу» склеивали март с январём, и месяц без жалоб
 * (лучший результат!) просто исчезал. Диапазон — `range` (выбранный период),
 * без него — от первого до последнего месяца с жалобами.
 */
export function monthlyComplaintStats(
  items: { occurred_on: string; value: number }[],
  range?: { from: string; to: string } | null,
): MonthlyComplaintStat[] {
  const map = new Map<string, MonthlyComplaintStat>();
  for (const c of items) {
    const month = c.occurred_on.slice(0, 7); // YYYY-MM
    const cur = map.get(month) ?? { month, count: 0, totalValue: 0 };
    cur.count += 1;
    cur.totalValue += Number(c.value) || 0;
    map.set(month, cur);
  }
  const known = [...map.keys()].sort();
  const first = range ? range.from.slice(0, 7) : known[0];
  const last = range ? range.to.slice(0, 7) : known[known.length - 1];
  if (!first || !last) return [];
  return monthsBetween(first, last).map((m) => map.get(m) ?? { month: m, count: 0, totalValue: 0 });
}

/** Все месяцы `YYYY-MM` от `first` до `last` включительно. */
export function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  const endY = Number(last.slice(0, 4));
  const endM = Number(last.slice(5, 7));
  // Потолок — страховка от кривой даты в данных (год 20260 и т.п.).
  while ((y < endY || (y === endY && m <= endM)) && out.length < 1200) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Начало окна «последние N дней» от календарной даты `today` (YYYY-MM-DD). */
export function recentWindowStart(today: string, days: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, d - days));
  return `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}-${String(start.getUTCDate()).padStart(2, "0")}`;
}
