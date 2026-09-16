// src/lib/fuel-audit/prices.ts — договорная цена на дату: строка станции, иначе базовая, иначе null.
// Нет цены — нетто не выдумываем (спек § 4.1): заправка получает price_id = null.
import type { FuelPrice, FuelProduct } from "@/types/database";

export type PriceRow = Pick<FuelPrice, "id" | "product" | "valid_from" | "valid_to" | "station_id" | "net_price">;

export function findPrice(prices: PriceRow[], product: FuelProduct, stationId: string, date: string): PriceRow | null {
  const covers = (p: PriceRow) => p.product === product && p.valid_from <= date && date <= p.valid_to;
  return prices.find((p) => p.station_id === stationId && covers(p)) ?? prices.find((p) => p.station_id === null && covers(p)) ?? null;
}

type PeriodRow = { valid_from: string; valid_to: string; station_id: string | null };

/**
 * Цены группами по периоду для экрана: новый период сверху, внутри периода сначала базовая
 * строка, потом исключения станций. Группируем по паре дат, а не по половинке месяца: цену
 * заводят и на месяц, и на произвольный отрезок, и слипшиеся разные периоды соврали бы о том,
 * что действует одновременно.
 */
export function groupPricesByPeriod<T extends PeriodRow>(prices: T[]): { from: string; to: string; rows: T[] }[] {
  const groups = new Map<string, { from: string; to: string; rows: T[] }>();
  for (const p of prices) {
    const key = `${p.valid_from}|${p.valid_to}`;
    const group = groups.get(key) ?? { from: p.valid_from, to: p.valid_to, rows: [] };
    group.rows.push(p);
    groups.set(key, group);
  }
  // Порядок задаём здесь, а не надеемся на порядок выборки: экран читается сверху вниз
  // «что действует сейчас», и база — точка отсчёта для исключений под ней.
  const sorted = [...groups.values()].sort((a, b) => (a.from === b.from ? b.to.localeCompare(a.to) : b.from.localeCompare(a.from)));
  for (const g of sorted) {
    g.rows.sort((a, b) => Number(a.station_id !== null) - Number(b.station_id !== null));
  }
  return sorted;
}
