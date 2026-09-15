// src/lib/fuel-audit/prices.ts — договорная цена на дату: строка станции, иначе базовая, иначе null.
// Нет цены — нетто не выдумываем (спек § 4.1): заправка получает price_id = null.
import type { FuelPrice, FuelProduct } from "@/types/database";

export type PriceRow = Pick<FuelPrice, "id" | "product" | "valid_from" | "valid_to" | "station_id" | "net_price">;

export function findPrice(prices: PriceRow[], product: FuelProduct, stationId: string, date: string): PriceRow | null {
  const covers = (p: PriceRow) => p.product === product && p.valid_from <= date && date <= p.valid_to;
  return prices.find((p) => p.station_id === stationId && covers(p)) ?? prices.find((p) => p.station_id === null && covers(p)) ?? null;
}
