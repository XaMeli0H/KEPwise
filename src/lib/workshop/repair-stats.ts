// Разрез расходов на ремонт машины по году и месяцам — ЧИСТАЯ логика (без I/O).
// Читает `getVehicleRepairStats` (src/lib/maintenance/query.ts); отменённые ремонты сюда
// не приходят — их отсекает запрос.
import { repairTotal } from "@/lib/maintenance/calc";

type PartCost = { quantity: number; unit_price: number; removed_at: string | null };

export type VehicleRepairStats = {
  year: number;
  /** Ремонтов за год по дате работы (без отменённых). */
  count: number;
  /** Сумма расходов за год: работа + живые запчасти. */
  total: number;
  /** Разрез по месяцам: индекс 0 — январь. */
  months: { count: number; total: number }[];
  /** Годы, в которых у машины есть ремонты, — для переключателя года. */
  years: number[];
};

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
  for (const r of inYear) {
    const sum = repairTotal(Number(r.labor_cost), partsByRepair.get(r.id) ?? []);
    const m = months[Number(r.occurred_on.slice(5, 7)) - 1];
    if (m) {
      m.count += 1;
      m.total += sum;
    }
    total += sum;
  }
  return { year, count: inYear.length, total, months, years };
}
