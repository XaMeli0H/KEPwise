// Чтения «Инвентаря»: реестр, карточка вещи, места. Пользовательский клиент —
// права решает RLS 223 (member_org_ids ∩ module_org_ids('inventory')); растущие
// выборки — постранично через readAll.
//
// Слепой счёт (спек 6.3, п. 2): пока открыт пересчёт с `blind_stock`, остаток
// вещей по количеству из его снимка не попадает в данные страницы вовсе —
// `quantity: null`, `quantityHidden: true`, в журнале карточки стёрты
// `qty_delta`/`qty_after` (последнее событие выдало бы тот же остаток).
// Через API остаток остаётся доступен — это договорённость, а не запрет базы
// (спек 14).
import "server-only";
import { cache } from "react";
import { authorNames } from "@/lib/auth/authors";
import type { OrgSessionContext } from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type {
  CountStatus,
  InventoryEvent,
  InventoryItem,
  InventoryPlace,
} from "@/types/inventory";
import { belowMinimum, canDeleteItem, valueClassHint } from "./logic";
import { matchesRegisterFilter, quantityHiddenFor, statusesFor, type RegisterFilter } from "./register";

export type { RegisterFilter } from "./register";

/** Место для выбора и подписи. Счётчики — по вещам места (списанные отдельно). */
export interface PlaceView {
  id: string;
  name: string;
  note: string | null;
  archived_at: string | null;
  /** Не списанные вещи на месте: пока они есть, в архив нельзя. */
  activeItems: number;
  /** Все вещи, включая списанные: пока они есть, удалить нельзя. */
  totalItems: number;
}

/** Открытый пересчёт локации (Inventursperre) — один на локацию. */
export interface OpenCountInfo {
  id: string;
  title: string;
  status: CountStatus;
  blindStock: boolean;
}

/** Строка реестра. `quantity` — null, пока остаток скрыт слепым счётом. */
export type RegisterItem = Pick<
  InventoryItem,
  | "id" | "kind" | "inventory_number" | "number_source" | "legacy_label" | "name" | "category"
  | "manufacturer" | "model" | "serial_number" | "place_id" | "place_detail" | "condition"
  | "status" | "unit" | "min_quantity" | "unit_cost_net" | "photo_path" | "label_applied_at"
  | "last_counted_at" | "disposed_on" | "disposal_reason" | "qr_code"
> & {
  quantity: number | null;
  quantityHidden: boolean;
  placeName: string;
  /** В снимке открытого пересчёта: кнопки состояния закрыты (Inventursperre). */
  inOpenCount: boolean;
  /** «Мало». При скрытом остатке — false: иначе флаг выдал бы остаток. */
  belowMinimum: boolean;
};

export interface RegisterView {
  /** Все места локации, архивные тоже (для подписи старых вещей). */
  places: PlaceView[];
  /** Вещи после фильтра, по названию. */
  items: RegisterItem[];
  openCount: OpenCountInfo | null;
  /** В локации нет ни одной вещи, даже списанной: экран зовёт заполнить реестр. */
  isEmpty: boolean;
  /** Вещей в выбранном статусе до чипов и поиска («ничего не найдено» ≠ «пусто»). */
  total: number;
}

/** Событие журнала с именем автора. */
export type ItemEventView = InventoryEvent & { authorName: string | null };

export interface ItemView {
  item: Omit<InventoryItem, "quantity"> & { quantity: number | null };
  quantityHidden: boolean;
  belowMinimum: boolean;
  /** Подсказка GWG — только у штучных (спек 2). */
  valueClass: "le250" | "gwg" | "over800" | null;
  place: { id: string; name: string; archived_at: string | null } | null;
  /** Inventursperre: какой открытый пересчёт держит вещь. */
  lock: { countId: string; title: string; status: CountStatus } | null;
  /** Кнопка «Удалить» вместо «Списать» (правило inventory_delete_item). */
  canDelete: boolean;
  /** Журнал, новые сверху (по деловой дате, затем по времени ввода). */
  events: ItemEventView[];
}

const ITEM_COLUMNS =
  "id, kind, inventory_number, number_source, legacy_label, name, category, manufacturer, model, " +
  "serial_number, place_id, place_detail, condition, status, unit, quantity, min_quantity, " +
  "unit_cost_net, photo_path, label_applied_at, last_counted_at, disposed_on, disposal_reason, qr_code";

type ItemRow = Omit<RegisterItem, "quantity" | "quantityHidden" | "placeName" | "inOpenCount" | "belowMinimum"> & {
  quantity: number | string;
};

const num = (v: number | string | null | undefined): number | null => (v == null ? null : Number(v));

/**
 * Сбой чтения — исключение, а не пустота (решение R9). Пустой ответ здесь врёт
 * опасно: реестр зовёт «заполнить с нуля», карточка теряет Inventursperre и
 * открывает слепой остаток, «Удалить» появляется у вещи с историей.
 */
function must<T extends { error: { message: string } | null }>(what: string, r: T): T {
  if (r.error) throw new Error(`inventory ${what}: ${r.error.message}`);
  return r;
}

async function readOpenCount(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<OpenCountInfo | null> {
  const { data, error } = await supabase
    .from("inventory_counts")
    .select("id, title, status, blind_stock")
    .eq("organization_id", orgId)
    .in("status", ["counting", "review"])
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`inventory open count: ${error.message}`);
  return data
    ? { id: data.id, title: data.title, status: data.status as CountStatus, blindStock: Boolean(data.blind_stock) }
    : null;
}

/** Вещи, у которых в открытом пересчёте живая строка (не снятая «добавлено по ошибке»). */
async function readLockedItemIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  countId: string,
): Promise<Set<string>> {
  const res = await readAll<{ item_id: string | null }>((from, to) =>
    supabase
      .from("inventory_count_lines")
      .select("item_id")
      .eq("organization_id", orgId)
      .eq("count_id", countId)
      .is("withdrawn_at", null)
      .not("item_id", "is", null)
      .order("id")
      .range(from, to),
  );
  const { data } = must("locked items", res);
  return new Set(data.map((r) => r.item_id).filter((id): id is string => Boolean(id)));
}

async function readPlaces(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<Pick<InventoryPlace, "id" | "name" | "note" | "archived_at">[]> {
  const res = await readAll<Pick<InventoryPlace, "id" | "name" | "note" | "archived_at">>((from, to) =>
    supabase
      .from("inventory_places")
      .select("id, name, note, archived_at")
      .eq("organization_id", orgId)
      .order("name")
      .order("id")
      .range(from, to),
  );
  return must("places", res).data;
}

/**
 * Места локации со счётчиками вещей. `orgId` — другая локация фирмы (диалог
 * переноса): RLS отдаст её места, только если у человека там есть «Инвентарь».
 */
export const loadPlaces = cache(async (session: OrgSessionContext, orgId?: string): Promise<PlaceView[]> => {
  const org = orgId ?? session.organization.id;
  const supabase = await createClient();
  const [places, itemsRes] = await Promise.all([
    readPlaces(supabase, org),
    readAll<{ place_id: string; status: string }>((from, to) =>
      supabase
        .from("inventory_items")
        .select("place_id, status")
        .eq("organization_id", org)
        .order("id")
        .range(from, to),
    ),
  ]);
  const items = must("place items", itemsRes).data;
  const active = new Map<string, number>();
  const total = new Map<string, number>();
  for (const i of items) {
    total.set(i.place_id, (total.get(i.place_id) ?? 0) + 1);
    if (i.status !== "disposed") active.set(i.place_id, (active.get(i.place_id) ?? 0) + 1);
  }
  // 240: у места-локации имени нет — подпись берётся из локации, а не из строки.
  return places.map((p) => ({
    ...p,
    name: p.name ?? "",
    activeItems: active.get(p.id) ?? 0,
    totalItems: total.get(p.id) ?? 0,
  }));
});

export const loadRegister = cache(
  async (session: OrgSessionContext, filter: RegisterFilter = {}): Promise<RegisterView> => {
    const orgId = session.organization.id;
    const supabase = await createClient();
    const [places, itemsRes, openCount, anyItem] = await Promise.all([
      loadPlaces(session),
      readAll<ItemRow>((from, to) =>
        supabase
          .from("inventory_items")
          .select(ITEM_COLUMNS)
          .eq("organization_id", orgId)
          .in("status", statusesFor(filter))
          .order("name")
          .order("id")
          .range(from, to)
          .overrideTypes<ItemRow[], { merge: false }>(),
      ),
      readOpenCount(supabase, orgId),
      supabase
        .from("inventory_items")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId),
    ]);
    must("items", itemsRes);
    must("item count", anyItem);
    const locked = openCount ? await readLockedItemIds(supabase, orgId, openCount.id) : new Set<string>();
    const placeName = new Map(places.map((p) => [p.id, p.name]));

    const all: RegisterItem[] = itemsRes.data.map((row) => {
      const inOpenCount = locked.has(row.id);
      const hidden = quantityHiddenFor(row, inOpenCount, openCount?.blindStock ?? false);
      const quantity = num(row.quantity) ?? 0;
      const min_quantity = num(row.min_quantity);
      return {
        ...row,
        unit_cost_net: num(row.unit_cost_net),
        min_quantity,
        quantity: hidden ? null : quantity,
        quantityHidden: hidden,
        placeName: placeName.get(row.place_id) ?? "",
        inOpenCount,
        belowMinimum: hidden ? false : belowMinimum({ kind: row.kind, status: row.status, quantity, min_quantity }),
      };
    });

    return {
      places,
      items: all.filter((i) => matchesRegisterFilter(i, filter)),
      openCount,
      isEmpty: (anyItem.count ?? 0) === 0 && all.length === 0,
      total: all.length,
    };
  },
);

type LineWithCount = {
  id: string;
  withdrawn_at: string | null;
  same_as_line_id: string | null;
  inventory_counts: { id: string; title: string; status: CountStatus; blind_stock: boolean } | null;
};

/** Карточка вещи этой локации; `null` — нет такой или она в другой локации (QR решает переход). */
export const loadItem = cache(async (session: OrgSessionContext, id: string): Promise<ItemView | null> => {
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("inventory_items")
    .select("*")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(`inventory item: ${error.message}`);
  if (!row) return null;
  const item = row as InventoryItem;

  const [placeRes, eventsRes, linesRes] = await Promise.all([
    supabase
      .from("inventory_places")
      .select("id, name, archived_at")
      .eq("id", item.place_id)
      .eq("organization_id", orgId)
      .maybeSingle(),
    readAll<InventoryEvent>((from, to) =>
      supabase
        .from("inventory_events")
        .select("*")
        .eq("organization_id", orgId)
        .eq("item_id", id)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readAll<LineWithCount>((from, to) =>
      supabase
        .from("inventory_count_lines")
        .select("id, withdrawn_at, same_as_line_id, inventory_counts!inner(id, title, status, blind_stock)")
        .eq("organization_id", orgId)
        .eq("item_id", id)
        .order("id")
        .range(from, to)
        // Строка снимка → один пересчёт (many-to-one): PostgREST отдаёт объект, не массив.
        .overrideTypes<LineWithCount[], { merge: false }>(),
    ),
  ]);

  must("item place", placeRes);
  must("item events", eventsRes);
  const lines = must("item count lines", linesRes).data;
  const lockLine = lines.find(
    (l) => l.withdrawn_at == null && (l.inventory_counts?.status === "counting" || l.inventory_counts?.status === "review"),
  );
  const lock = lockLine?.inventory_counts
    ? { countId: lockLine.inventory_counts.id, title: lockLine.inventory_counts.title, status: lockLine.inventory_counts.status }
    : null;
  // Как страж удаления 223 и inventory_item_deletable: строки аннулированных
  // пересчётов и снятые («добавлено по ошибке», «та же вещь») не считаются.
  const liveCountLines = lines.filter(
    (l) => l.inventory_counts?.status !== "annulled" && l.withdrawn_at == null && l.same_as_line_id == null,
  ).length;

  const quantityHidden = quantityHiddenFor(item, lock != null, lockLine?.inventory_counts?.blind_stock ?? false);
  const quantity = num(item.quantity) ?? 0;
  const min_quantity = num(item.min_quantity);
  const unit_cost_net = num(item.unit_cost_net);
  const names = await authorNames(supabase, eventsRes.data.map((e) => e.created_by));

  return {
    item: {
      ...item,
      quantity: quantityHidden ? null : quantity,
      min_quantity,
      unit_cost_net,
      disposal_proceeds_net: num(item.disposal_proceeds_net),
    },
    quantityHidden,
    belowMinimum: quantityHidden ? false : belowMinimum({ kind: item.kind, status: item.status, quantity, min_quantity }),
    valueClass: valueClassHint({ kind: item.kind, unit_cost_net }),
    place: placeRes.data ?? null,
    lock,
    canDelete: canDeleteItem(eventsRes.data, liveCountLines),
    events: eventsRes.data.map((e) => ({
      ...e,
      qty_delta: quantityHidden ? null : num(e.qty_delta),
      qty_after: quantityHidden ? null : num(e.qty_after),
      authorName: e.created_by ? (names.get(e.created_by) || null) : null,
    })),
  };
});
