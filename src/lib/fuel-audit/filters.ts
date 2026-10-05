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
import { stationLabel } from "./station-name";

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

/** Длиннее поиск не бывает: дальше это уже не поиск, а мусор в адресе. */
export const QUERY_MAX = 60;

/**
 * Поиск из адреса: без пробелов по краям, в нижнем регистре, обрезанный по длине.
 * Пустая строка — «искать нечего», а не «ничего не найдено».
 */
export function parseQuery(raw: string | null | undefined): string {
  return typeof raw === "string" ? raw.trim().slice(0, QUERY_MAX).toLowerCase() : "";
}

export type SearchableRow = Pick<FuelTransaction, "card_number_raw" | "card_label_raw"> & {
  station: { short_name: string; name_raw: string } | null;
  vehicle: { fleet_number: string; plate_number: string } | null;
  employee: { full_name: string } | null;
};

/**
 * Пробелы внутри значения для сравнения убираем с ОБЕИХ сторон: номер карты живёт в базе
 * как «7008 4412 0001», а набирают его слитно — «70084412»; то же у госномера
 * («B-KE1234» против «B-KE 1234»). Показываем при этом исходное значение, не сжатое.
 */
function squash(value: string): string {
  return value.toLowerCase().replace(/\s+/g, "");
}

/**
 * Совпадение строки с поиском (спек § 7, экран 1). Ищем по тому, чем человек называет
 * заправку вслух: номер и метка карты, водитель, номер в парке и госномер машины,
 * короткое и полное имя станции. Подстрока без учёта регистра и без учёта пробелов —
 * фамилию и «B-KE 1234» набирают по куску, а не целиком.
 *
 * Фильтрует УЖЕ полученные строки периода — нового запроса нет: итоги остаются за весь
 * период, и поиск не должен их менять (иначе «нетто» под поиском стало бы неправдой).
 */
export function matchesQuery(row: SearchableRow, query: string): boolean {
  const needle = squash(query);
  if (!needle) return true;
  const fields = [
    row.card_number_raw,
    row.card_label_raw,
    row.employee?.full_name,
    row.vehicle?.fleet_number,
    row.vehicle?.plate_number,
    row.station?.short_name,
    row.station?.name_raw,
    stationLabel(row.station),
  ];
  return fields.some((f) => typeof f === "string" && squash(f).includes(needle));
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
 * Адрес списка с периодом, фильтром и поиском. `anchor` — первый день периода: по нему
 * `periodFromSearch` восстанавливает тот же период (у «свой» дополнительно from/to).
 * Фильтр «все» и пустой поиск в адрес не пишем — короткая ссылка для обычного случая.
 *
 * Поиск живёт в адресе наравне с периодом и фильтром: иначе чип или стрелка периода
 * молча сбрасывали бы его, и человек видел бы другой список, не поняв почему.
 */
export function transactionsHref(
  period: Period,
  filter: TxFilter = "all",
  basePath = "/fuel/transactions",
  query = "",
): string {
  const params = new URLSearchParams({ preset: period.preset, anchor: period.from });
  if (period.preset === "custom") {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  if (filter !== "all") params.set("filter", filter);
  const q = parseQuery(query);
  if (q) params.set("q", q);
  return `${basePath}?${params}`;
}
