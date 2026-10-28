// Разрез расходов на ремонт машины по году и месяцам — ЧИСТАЯ логика (без I/O).
// Читает `getVehicleRepairStats` (src/lib/maintenance/query.ts); отменённые ремонты сюда
// не приходят — их отсекает запрос.
import { cents, repairTotal } from "@/lib/maintenance/calc";

type PartCost = { quantity: number; unit_price: number; removed_at: string | null; price_known?: boolean; line_total?: number | null };

export type VehicleRepairStats = {
  year: number;
  /** Ремонтов за год по дате работы (без отменённых). */
  count: number;
  /** Сумма расходов за год: работа + живые запчасти. */
  total: number;
  /** Живые запчасти ремонтов года, чья цена неизвестна: в `total` они не входят (итог занижен). */
  unknownPrice: number;
  /** Разрез по месяцам: индекс 0 — январь. */
  months: { count: number; total: number }[];
  /** Годы, в которых у машины есть ремонты, — для переключателя года. */
  years: number[];
};

/** Сколько живых запчастей без известной цены: их нет в сумме, экран говорит об этом рядом с итогом. */
export function unknownPriceCount(parts: { removed_at: string | null; price_known?: boolean }[]): number {
  return parts.filter((p) => !p.removed_at && p.price_known === false).length;
}

/** Ремонты выбранного года: по ним читаются запчасти. Год — по дате работы (`occurred_on`). */
export function repairsOfYear<T extends { occurred_on: string }>(repairs: T[], year: number): T[] {
  return repairs.filter((r) => r.occurred_on.startsWith(`${year}-`));
}

/**
 * Год и месяц — из строки даты, без `Date`: 31 декабря и 1 января не переезжают в соседний
 * год из-за часового пояса. `years` — по всем ремонтам машины (новые сверху), остальное —
 * только по выбранному году.
 */
export function repairStatsByYear(
  repairs: { id: string; occurred_on: string; labor_cost: number | string }[],
  partsByRepair: ReadonlyMap<string, PartCost[]>,
  year: number,
): VehicleRepairStats {
  const years = [...new Set(repairs.map((r) => Number(r.occurred_on.slice(0, 4))))].sort((a, b) => b - a);
  const inYear = repairsOfYear(repairs, year);
  const months = Array.from({ length: 12 }, () => ({ count: 0, total: 0 }));
  let total = 0;
  let unknownPrice = 0;
  for (const r of inYear) {
    const parts = partsByRepair.get(r.id) ?? [];
    // Итог ремонта — тем же правилом, что в карточке и списке (строка запчасти до центов).
    const sum = repairTotal(Number(r.labor_cost), parts);
    const m = months[Number(r.occurred_on.slice(5, 7)) - 1];
    if (m) {
      m.count += 1;
      m.total = cents(m.total + sum);
    }
    total = cents(total + sum);
    unknownPrice += unknownPriceCount(parts);
  }
  return { year, count: inYear.length, total, unknownPrice, months, years };
}
