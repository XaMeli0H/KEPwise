// src/lib/import/inventory-server.ts — контекст листа «Inventar» из базы.
//
// Один и тот же контекст строят предпросмотр (роут разбора) и запись (importAll):
// решение по строке принимает inventory-rows.ts, а здесь только чтение —
// пользовательским клиентом, под RLS «Инвентаря». Ошибка чтения — исключение:
// план по неполному списку номеров завёл бы дубль там, где надо обновить.
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { itemInputFromRow } from "@/lib/inventory/input";
import { normalizeNumber, prefixNumber } from "@/lib/inventory/logic";
import type { InventoryItem } from "@/types/inventory";
import type { InventoryCandidate } from "./schema";
import { numberKey, placeKey, type CurrentItem, type InventoryRowContext } from "./inventory-rows";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Описательные колонки и состояние — то, с чем сверяется строка файла. */
const ITEM_COLUMNS =
  "id, kind, name, inventory_number, category, manufacturer, model, serial_number, place_id, place_detail, " +
  "condition, status, unit, quantity, min_quantity, purchased_on, unit_cost_net, supplier, invoice_number, " +
  "warranty_until, note, legacy_label";

/** Префикс из формы: обрезка, не длиннее 10 знаков; пусто — без префикса. */
export function cleanPrefix(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const p = raw.trim();
  return p === "" ? null : p.slice(0, 10);
}

export async function loadInventoryContext(
  supabase: Db,
  orgId: string,
  rows: InventoryCandidate[],
  prefix: string | null,
): Promise<InventoryRowContext> {
  const [items, places] = await Promise.all([
    readAll<InventoryItem>((from, to) =>
      supabase
        .from("inventory_items")
        .select(ITEM_COLUMNS)
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to)
        .overrideTypes<InventoryItem[], { merge: false }>(),
    ),
    readAll<{ id: string; name: string; archived_at: string | null }>((from, to) =>
      supabase
        .from("inventory_places")
        .select("id, name, archived_at")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (items.error) throw new Error(`inventory import items: ${items.error.message}`);
  if (places.error) throw new Error(`inventory import places: ${places.error.message}`);

  const placeName = new Map(places.data.map((p) => [p.id, p.name]));
  const activePlaces = new Map<string, string>();
  for (const p of places.data) if (!p.archived_at) activePlaces.set(placeKey(p.name), p.id);

  const existingHere = new Map<string, string>();
  const current = new Map<string, CurrentItem>();
  for (const row of items.data) {
    existingHere.set(numberKey(row.inventory_number), row.id);
    current.set(row.id, {
      ...itemInputFromRow(row),
      id: row.id,
      status: row.status,
      placeName: placeName.get(row.place_id) ?? "",
    });
  }

  // Номера файла (и они же с префиксом), которых нет здесь, — спросим у базы,
  // не заняты ли они в другой локации фирмы.
  const asked = new Set<string>();
  for (const r of rows) {
    if (r.inventory_number == null) continue;
    const n = normalizeNumber(String(r.inventory_number));
    if (!n) continue;
    for (const candidate of prefix ? [n, prefixNumber(prefix, n)] : [n]) {
      if (!existingHere.has(numberKey(candidate))) asked.add(candidate);
    }
  }
  const existingElsewhere = new Map<string, string>();
  if (asked.size) {
    // Функция отдаёт набор строк — и PostgREST режет его на тысяче молча:
    // номера сверх неё не попали бы в план. Читаем страницами.
    const numbers = [...asked];
    const { data, error } = await readAll<{ number_key: string; location_label: string | null }>((from, to) =>
      supabase
        .rpc("inventory_import_numbers", { p_org: orgId, p_numbers: numbers })
        .order("number_key")
        .range(from, to),
    );
    if (error) throw new Error(`inventory import numbers: ${error.message}`);
    for (const r of data) {
      existingElsewhere.set(r.number_key, r.location_label ?? "");
    }
  }

  return { existingHere, existingElsewhere, places: activePlaces, prefix, current };
}
