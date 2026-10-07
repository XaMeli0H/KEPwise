/**
 * Ставки минималки (платформа ведёт, § 5.4 спека) и условия оплаты сотрудника (§ 5.2).
 * Чистый модуль: без I/O. Даты — ISO `YYYY-MM-DD`, месяц — `YYYY-MM`; сравнение строк
 * лексикографически корректно для такого формата.
 */
import { monthBounds } from "@/lib/fleet-usage/calendar";

export interface WageRate {
  id: string;
  validFrom: string;
  wageCents: number;
  minijobLimitCents: number;
  voidedAt: string | null;
}

export interface PayTerm {
  id: string;
  validFrom: string;
  kind: "hourly" | "monthly";
  amountCents: number;
  createdAt: string;
  voidedAt: string | null;
}

/** Ставка, действующая на 1-е число месяца: неотменённая с самой поздней `validFrom` ≤ 1-го. */
export function rateFor(month: string, rates: WageRate[]): WageRate | null {
  const first = monthBounds(month).first;
  let best: WageRate | null = null;
  for (const r of rates) {
    if (r.voidedAt || r.validFrom > first) continue;
    if (!best || r.validFrom > best.validFrom) best = r;
  }
  return best;
}

/**
 * Напоминание платформе: с 1 ноября (включительно) нет неотменённой ставки с 1 января
 * следующего года. До ноября — всегда false.
 */
export function missingNextYearRate(rates: WageRate[], today: string): boolean {
  const year = Number(today.slice(0, 4));
  if (today < `${year}-11-01`) return false;
  const target = `${year + 1}-01-01`;
  return !rates.some((r) => !r.voidedAt && r.validFrom === target);
}

/**
 * Условие оплаты месяца: неотменённая с `validFrom` ≤ конца месяца, самая поздняя по дате;
 * при равных датах — позже созданная.
 */
export function payTermFor(month: string, terms: PayTerm[]): PayTerm | null {
  const last = monthBounds(month).last;
  let best: PayTerm | null = null;
  for (const t of terms) {
    if (t.voidedAt || t.validFrom > last) continue;
    if (
      !best ||
      t.validFrom > best.validFrom ||
      (t.validFrom === best.validFrom && t.createdAt > best.createdAt)
    ) {
      best = t;
    }
  }
  return best;
}
