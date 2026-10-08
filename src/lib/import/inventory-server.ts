// src/lib/import/inventory-server.ts — контекст листа «Inventar» из базы.
//
// Один и тот же контекст строят предпросмотр (роут разбора) и запись (importAll):
// решение по строке принимает inventory-rows.ts, а здесь только чтение —
// пользовательским клиентом, под RLS «Инвентаря». Ошибка чтения — исключение:
// план по неполному списку номеров завёл бы дубль там, где надо обновить.
//
// Инвентарь общий на фирму (240): вещи и места читаются на головной организации
// (`inventoryOrgId`), а что из них человек видит — решает RLS по местам. Загрузка
// (строка `import_runs`, файл, архив) при этом остаётся на активной локации.
import type { OrgSessionContext } from "@/lib/auth/session";
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { itemInputFromRow } from "@/lib/inventory/input";
import { normalizeNumber } from "@/lib/inventory/logic";
import { inventoryOrgId } from "@/lib/inventory/org";
import { buildPlaceTree } from "@/lib/inventory/place-tree";
import { loadPlaceLabels } from "@/lib/inventory/query";
import type { InventoryItem } from "@/types/inventory";
import type { InventoryCandidate } from "./schema";
import { numberKey, type CurrentItem, type InventoryRowContext } from "./inventory-rows";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Описательные колонки и состояние — то, с чем сверяется строка файла. */
const ITEM_COLUMNS =
  "id, kind, name, inventory_number, category, manufacturer, model, serial_number, place_id, place_detail, " +
  "condition, status, unit, quantity, min_quantity, purchased_on, unit_cost_net, supplier, invoice_number, " +
  "warranty_until, note, legacy_label";

export async function loadInventoryContext(
  supabase: Db,
  session: OrgSessionContext,
  rows: InventoryCandidate[],
): Promise<InventoryRowContext> {
  const headId = inventoryOrgId(session);
  const [items, places] = await Promise.all([
    readAll<InventoryItem>((from, to) =>
      supabase
        .from("inventory_items")
        .select(ITEM_COLUMNS)
        .eq("organization_id", headId)
        .order("id")
        .range(from, to)
        .overrideTypes<InventoryItem[], { merge: false }>(),
    ),
    loadPlaceLabels(session),
  ]);
  if (items.error) throw new Error(`inventory import items: ${items.error.message}`);

  const existing = new Map<string, string>();
  const current = new Map<string, CurrentItem>();
  for (const row of items.data) {
    existing.set(numberKey(row.inventory_number), row.id);
    current.set(row.id, {
      ...itemInputFromRow(row),
      id: row.id,
      status: row.status,
      placeId: row.place_id,
      placeName: places.labels.get(row.place_id) ?? "",
    });
  }

  // Номера файла, которых среди видимых вещей нет, — спросим у базы, не заняты ли
  // они в фирме в месте, которого человек не видит.
  const asked = new Set<string>();
  for (const r of rows) {
    if (r.inventory_number == null) continue;
    const n = normalizeNumber(String(r.inventory_number));
    if (n && !existing.has(numberKey(n))) asked.add(n);
  }
  const hidden = new Set<string>();
  if (asked.size) {
    // Функция отдаёт набор строк — и PostgREST режет его на тысяче молча:
    // номера сверх неё не попали бы в план. Читаем страницами.
    const numbers = [...asked];
    const { data, error } = await readAll<{ number_key: string }>((from, to) =>
      supabase
        .rpc("inventory_import_numbers", { p_org: headId, p_numbers: numbers })
        .order("number_key")
        .range(from, to),
    );
    if (error) throw new Error(`inventory import numbers: ${error.message}`);
    for (const r of data) hidden.add(r.number_key);
  }

  // Выбирать и заводить можно только среди неархивных мест.
  const tree = buildPlaceTree(
    places.rows.filter((p) => !p.archived_at),
    places.locations,
  );
  return { existing, hidden, tree, current };
}
