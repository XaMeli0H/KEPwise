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
import { needsBinding } from "./audited";
import type { MonthKey } from "./month";
import { isIsoDate } from "./period";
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
  vehicle: { plate_number: string } | null;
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
 * заправку вслух: номер и метка карты, водитель, госномер машины,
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
  // «Без привязки» — те, кого аудит просит привязать: AdBlue не просит (12.11).
  if (filter === "unresolved") return needsBinding(row);
  const product = filterProduct(filter);
  return product === null || row.product === product;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Месяц экрана из адреса (спек § 4.4). `?month=YYYY-MM` — единственный живой параметр;
 * старые ссылки (`preset`/`anchor`/`from`/`to` — закладки, письма, чужие экраны) приводятся
 * к месяцу якоря, а без якоря — к месяцу `from`. Мусор и пустой адрес — текущий месяц.
 */
export function monthFromSearch(
  params: { month?: string; preset?: string; anchor?: string; from?: string; to?: string },
  today: string,
): MonthKey {
  if (params.month && MONTH_RE.test(params.month)) return params.month;
  if (params.anchor && isIsoDate(params.anchor)) return params.anchor.slice(0, 7);
  if (params.from && isIsoDate(params.from)) return params.from.slice(0, 7);
  return today.slice(0, 7);
}

/**
 * Адрес журнала за месяц с фильтром и поиском. Фильтр «все» и пустой поиск в адрес не
 * пишем — короткая ссылка для обычного случая. Поиск живёт в адресе наравне с месяцем и
 * фильтром: иначе чип или стрелка месяца молча сбрасывали бы его.
 */
export function transactionsHref(month: MonthKey, filter: TxFilter = "all", query = ""): string {
  const params = new URLSearchParams({ month });
  if (filter !== "all") params.set("filter", filter);
  const q = parseQuery(query);
  if (q) params.set("q", q);
  return `/fuel/transactions?${params}`;
}
