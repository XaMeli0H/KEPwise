// src/lib/import/catalog.ts — общий справочник марок и моделей (миграция 084).
//
// Единственные данные, которыми организации делятся между собой: названия
// техники. Марка, которую завела одна компания, назавтра подсказывается
// следующей. Всё, что является данными компании — водители, госномера, туры, —
// сюда НЕ попадает и живёт под RLS своей организации.
//
// Таблица закрыта от PostgREST полностью, работаем только через две функции
// (`security definer`), поэтому наружу уходит лишь пара «вид → название».
import type { createClient } from "@/lib/supabase/server";
import { spellingKey } from "./values";

type Db = Awaited<ReturnType<typeof createClient>>;

export type VehicleCatalog = { makes: string[]; models: string[] };

export const EMPTY_CATALOG: VehicleCatalog = { makes: [], models: [] };

/** Справочник для подсказок. Сбой чтения не должен ронять выдачу шаблона. */
export async function listVehicleCatalog(supabase: Db): Promise<VehicleCatalog> {
  const { data, error } = await supabase.rpc("vehicle_catalog_list");
  if (error || !data) return EMPTY_CATALOG;
  const rows = data as { kind: string; value: string }[];
  return {
    makes: rows.filter((r) => r.kind === "make").map((r) => r.value),
    models: rows.filter((r) => r.kind === "model").map((r) => r.value),
  };
}

/**
 * Пополнение справочника. Отбор мусора и разрешение конфликтов написаний — в
 * самой функции БД, здесь только доставка. Ошибки глотаем: справочник — удобство,
 * из-за него не должен падать импорт или создание машины.
 */
export async function recordVehicleCatalog(
  supabase: Db,
  orgId: string,
  entries: { make?: string | null; model?: string | null }[],
): Promise<void> {
  const seen = new Set<string>();
  const calls: PromiseLike<unknown>[] = [];
  for (const entry of entries) {
    for (const [kind, value] of [
      ["make", entry.make],
      ["model", entry.model],
    ] as const) {
      const text = value?.trim();
      if (!text) continue;
      const key = `${kind}:${spellingKey(text)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // `.then()` — билдер запроса Supabase «thenable», но не Promise.
      calls.push(
        supabase
          .rpc("vehicle_catalog_add", { p_kind: kind, p_value: text, p_org: orgId })
          .then((r) => r),
      );
    }
  }
  await Promise.allSettled(calls);
}

/**
 * Подтягивает написание к тому, что уже в справочнике: «byd» после «BYD»
 * становится «BYD». Делается ДО предпросмотра, чтобы человек видел ровно то,
 * что уйдёт в базу.
 */
export function applyCatalogSpelling<T extends { make?: string; model?: string }>(
  rows: T[],
  catalog: VehicleCatalog,
): T[] {
  const known = {
    make: new Map(catalog.makes.map((v) => [spellingKey(v), v])),
    model: new Map(catalog.models.map((v) => [spellingKey(v), v])),
  };
  return rows.map((row) => {
    const make = row.make ? (known.make.get(spellingKey(row.make)) ?? row.make) : row.make;
    const model = row.model ? (known.model.get(spellingKey(row.model)) ?? row.model) : row.model;
    return make === row.make && model === row.model ? row : { ...row, make, model };
  });
}
