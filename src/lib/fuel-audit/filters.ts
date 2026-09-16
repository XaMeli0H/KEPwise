// src/lib/fuel-audit/filters.ts — чипы-фильтры списка заправок и адрес экрана.
//
// Почему отдельный модуль, а не три тернарника на странице: фильтр и период живут в
// ОДНОМ адресе, и ссылка чипа обязана сохранять период (иначе человек, выбрав «без
// привязки», молча уезжает на текущий период счёта и видит другие числа). Сборка адреса
// и разбор фильтра — чистые функции, под тестом.
//
// Аннулированные строки (решение 15) видны только под своим чипом: в «Все», в продукте и
// в «без привязки» их нет, потому что они вне сумм — иначе список и итоги расходятся.
import type { FuelProduct, FuelTransaction } from "@/types/database";
import type { Period } from "./period";

const PRODUCTS: readonly FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

export type TxFilter = "all" | "unresolved" | "voided" | `product:${FuelProduct}`;

/** Чужое значение из адреса — «все», а не пустой список без объяснения. */
export function parseFilter(raw: string | null | undefined): TxFilter {
  if (raw === "unresolved" || raw === "voided") return raw;
  if (typeof raw === "string" && raw.startsWith("product:")) {
    const product = raw.slice("product:".length) as FuelProduct;
    if (PRODUCTS.includes(product)) return `product:${product}`;
  }
  return "all";
}

export function productFilter(product: FuelProduct): TxFilter {
  return `product:${product}`;
}

/** Продукт фильтра или null, если фильтр не про продукт. */
export function filterProduct(filter: TxFilter): FuelProduct | null {
  return filter.startsWith("product:") ? (filter.slice("product:".length) as FuelProduct) : null;
}

export type FilterableRow = Pick<FuelTransaction, "product" | "resolution" | "voided_at">;

export function matchesFilter(row: FilterableRow, filter: TxFilter): boolean {
  if (filter === "voided") return !!row.voided_at;
  if (row.voided_at) return false;
  if (filter === "unresolved") return row.resolution !== "resolved" && row.resolution !== "override";
  const product = filterProduct(filter);
  return product === null || row.product === product;
}

/**
 * Адрес списка с периодом и фильтром. `anchor` — первый день периода: по нему
 * `periodFromSearch` восстанавливает тот же период (у «свой» дополнительно from/to).
 * Фильтр «все» в адрес не пишем — короткая ссылка для обычного случая.
 */
export function transactionsHref(
  period: Period,
  filter: TxFilter = "all",
  basePath = "/fuel/transactions",
): string {
  const params = new URLSearchParams({ preset: period.preset, anchor: period.from });
  if (period.preset === "custom") {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  if (filter !== "all") params.set("filter", filter);
  return `${basePath}?${params}`;
}
