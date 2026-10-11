// src/lib/fuel-audit/recompute-diff.ts — чистая часть пересчёта: нормализация numeric и «изменилось ли».
// PostgREST отдаёт numeric числом, но при смене настроек может прийти строкой ("111.80");
// без нормализации 111.8 !== "111.80", и пересчёт переписывал бы каждую строку каждый раз.
import type { Resolved } from "./resolve";
import { halfKeyFor } from "./rules";

export function toNum(v: number | string): number {
  return typeof v === "number" ? v : Number(v);
}

export function toNumOrNull(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  return toNum(v);
}

export const DERIVED_FIELDS = ["card_id", "employee_id", "vehicle_id", "resolution", "price_id", "net_price", "net_amount"] as const;

type Stored = { [K in (typeof DERIVED_FIELDS)[number]]: K extends "net_price" | "net_amount" ? number | string | null : Resolved[K] };

/** true — сохранённые производные поля отличаются от свежего расчёта, строку надо переписать. */
export function derivedChanged(stored: Stored, fresh: Resolved): boolean {
  return (
    stored.card_id !== fresh.card_id ||
    stored.employee_id !== fresh.employee_id ||
    stored.vehicle_id !== fresh.vehicle_id ||
    stored.resolution !== fresh.resolution ||
    stored.price_id !== fresh.price_id ||
    toNumOrNull(stored.net_price) !== fresh.net_price ||
    toNumOrNull(stored.net_amount) !== fresh.net_amount
  );
}

/** Режет массив на куски: длинный `in(...)` не влезает в URL, а записи идут пачками. */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Колонка `fuel_transactions`, по которой ищется область пересчёта. */
export type ScopeColumn = "employee_id" | "vehicle_id" | "card_id" | "card_number_raw" | "card_label_raw";

/**
 * Что изменилось у вызывающего — вход области пересчёта (`RecomputeScope` в
 * `recompute-server.ts` это он же).
 */
export type ScopeInput = {
  /** Держатели, чья привязка могла измениться: прежний и новый водитель. */
  employeeIds?: (string | null | undefined)[];
  vehicleIds?: (string | null | undefined)[];
  cardIds?: (string | null | undefined)[];
  /**
   * Номера карт — заведённых и переименованных. Отдельное измерение, потому что по
   * `card_id` такие строки не находятся: заправка, загруженная когда карты в реестре ещё
   * не было, лежит с `card_id = null` («карта неизвестна»), и заведение карты не
   * перепривязывало её никогда. Резолвер ищет карту по `card_number_raw`, а не нашёл — по
   * второму значению карты из документа (`card_label_raw`, `cardByDocLabel`). Ищем так же,
   * в обеих колонках: карту завели под 2642290 — строки, где 2642290 стоит вторым
   * значением, тоже обязаны перепривязаться.
   */
  cardNumbers?: (string | null | undefined)[];
};

/**
 * Обрезанные непустые значения без повторов, порядок — как пришёл. Обрезаем по краям и
 * только по краям: внутри номера карты пробелы значащие («7008 4412 0001»).
 */
function cleanValues(xs?: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of xs ?? []) {
    if (typeof x !== "string") continue;
    const value = x.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/**
 * Запросы, которыми собирается область пересчёта: по одному на измерение, пустые
 * измерения выкинуты (пустой `in(...)` — это запрос впустую). Чистая часть, чтобы
 * правило «что именно перепривязываем» проверялось тестом, а не только глазами.
 */
export function scopeQueries(scope: ScopeInput): { column: ScopeColumn; values: string[] }[] {
  const dimensions: [ScopeColumn, (string | null | undefined)[] | undefined][] = [
    ["employee_id", scope.employeeIds],
    ["vehicle_id", scope.vehicleIds],
    ["card_id", scope.cardIds],
    ["card_number_raw", scope.cardNumbers],
    ["card_label_raw", scope.cardNumbers],
  ];
  return dimensions
    .map(([column, values]) => ({ column, values: cleanValues(values) }))
    .filter((q) => q.values.length > 0);
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Половины счёта («2026-09-H2») заправок, которые пересчёт привязки и цены ПЕРЕПИСАЛ, — без
 * повторов, по возрастанию. По ним вызывающий обновляет находки там, где данные действительно
 * изменились, в том числе в закрытом месяце (с проверкой «открыть снова»). Половина — по
 * местному дню заправки (`occurred_local`), как у счёта и у правил; испорченное время пропускается.
 */
export function updatedHalves(rows: readonly { occurred_local: string }[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    const day = typeof r.occurred_local === "string" ? r.occurred_local.slice(0, 10) : "";
    if (ISO_DAY_RE.test(day)) out.add(halfKeyFor(day));
  }
  return [...out].sort();
}
