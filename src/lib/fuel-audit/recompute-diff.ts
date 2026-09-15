// src/lib/fuel-audit/recompute-diff.ts — чистая часть пересчёта: нормализация numeric и «изменилось ли».
// PostgREST отдаёт numeric числом, но при смене настроек может прийти строкой ("111.80");
// без нормализации 111.8 !== "111.80", и пересчёт переписывал бы каждую строку каждый раз.
import type { Resolved } from "./resolve";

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
