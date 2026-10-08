// Чтения «Инвентаря»: реестр, карточка вещи, места. Инвентарь общий на фирму
// (240): все строки — на головной организации (`inventoryOrgId`), а что человеку
// видно, решает RLS 240–241 по местам (место-локацию, её комнаты и вещи в них видят
// члены этой локации, общие места — все с правом). Растущие выборки — постранично
// через readAll.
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
import type { CountStatus, InventoryEvent, InventoryItem } from "@/types/inventory";
import { locationLabelsForCompany } from "./locations-server";
import { belowMinimum, canDeleteItem, valueClassHint } from "./logic";
import { inventoryOrgId } from "./org";
import {
  buildPlaceTree,
  expandPlaceIds,
  placeFullLabel,
  type LocationInfo,
  type PlaceNode,
  type PlaceRow,
} from "./place-tree";
import { matchesRegisterFilter, quantityHiddenFor, statusesFor, type RegisterFilter } from "./register";

export type { RegisterFilter } from "./register";

export type PlaceTree = ReturnType<typeof buildPlaceTree>;
/** Вещи места: `active` — не списанные (пока есть, в архив нельзя), `total` — все (пока есть, удалить нельзя). */
export type PlaceCounts = Map<string, { active: number; total: number }>;
/** Видимое место-локация: id места, локация и её подпись (для «Добавить комнату» и «Изменить, где место»). */
export interface LocationPlace {
  placeId: string;
  orgId: string;
  label: string;
}
export interface PlacesData {
  tree: PlaceTree;
  counts: PlaceCounts;
  /**
   * Все видимые места-локации (головная первой) — и те, что дерево одной локации не
   * показывает, пока в них пусто. Видно место-локацию = человек состоит в локации: туда он
   * может завести комнату и переложить место.
   */
  locationPlaces: LocationPlace[];
}

/**
 * Место плоским списком — для выбора и простых списков, в порядке дерева. `name` —
 * полная подпись («Potsdam · Склад» при нескольких локациях, иначе имя комнаты;
 * у места-локации — подпись локации).
 */
export interface PlaceView extends PlaceRow {
  name: string;
  /** Не списанные вещи на месте: пока они есть, в архив нельзя. */
  activeItems: number;
  /** Все вещи, включая списанные: пока они есть, удалить нельзя. */
  totalItems: number;
}

/** Открытый пересчёт (Inventursperre) — один на фирму (242). */
export interface OpenCountInfo {
  id: string;
  title: string;
  status: CountStatus;
  blindStock: boolean;
  countNo: number;
  startedByName: string;
  startedAt: string;
  /** Рамка пересчёта (развёрнутая) — для баннера: видимые подписи и «и ещё N». */
  placeIds: string[] | null;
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
  /** Видимые места фирмы плоским списком, архивные тоже (для подписи старых вещей). */
  places: PlaceView[];
  /** Те же места деревом (место-локации с комнатами, общие места). */
  tree: PlaceTree;
  /** Вещи после фильтра, по названию. */
  items: RegisterItem[];
  openCount: OpenCountInfo | null;
  /** Человеку не видно ни одной вещи фирмы, даже списанной: экран зовёт заполнить реестр. */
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
    .select("id, title, status, blind_stock, count_no, started_by_name, started_at, place_ids")
    .eq("organization_id", orgId)
    .in("status", ["counting", "review"])
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`inventory open count: ${error.message}`);
  return data
    ? {
        id: data.id,
        title: data.title,
        status: data.status as CountStatus,
        blindStock: Boolean(data.blind_stock),
        countNo: Number(data.count_no),
        startedByName: String(data.started_by_name ?? ""),
        startedAt: String(data.started_at),
        placeIds: (data.place_ids as string[] | null) ?? null,
      }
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

const PLACE_COLUMNS = "id, kind, name, note, archived_at, location_org_id, parent_place_id";

/** Места фирмы, видимые человеку (RLS), все — и архивные. */
async function readPlaceRows(supabase: Awaited<ReturnType<typeof createClient>>, headId: string): Promise<PlaceRow[]> {
  const res = await readAll<PlaceRow>((from, to) =>
    supabase
      .from("inventory_places")
      .select(PLACE_COLUMNS)
      .eq("organization_id", headId)
      .order("id")
      .range(from, to)
      .overrideTypes<PlaceRow[], { merge: false }>(),
  );
  return must("places", res).data;
}

type PlaceContext = {
  rows: PlaceRow[];
  locations: LocationInfo[];
  byId: Map<string, PlaceRow>;
  multiLocation: boolean;
};

/**
 * Основа подписей мест: видимые строки мест и ВСЕ локации фирмы (сколько их —
 * решает, показывать ли уровень локации; знать это надо и тому, кто в одной).
 */
const loadPlaceContext = cache(async (session: OrgSessionContext): Promise<PlaceContext> => {
  const supabase = await createClient();
  const [rows, locations] = await Promise.all([
    readPlaceRows(supabase, inventoryOrgId(session)),
    locationLabelsForCompany(session),
  ]);
  return { rows, locations, byId: new Map(rows.map((r) => [r.id, r] as const)), multiLocation: locations.length > 1 };
});

/** Видимые места фирмы (и архивные) с полными подписями — пересчёт, баннер, протокол. */
export interface PlaceLabels {
  rows: PlaceRow[];
  /** id места → полная подпись («Potsdam · Склад», у одной локации — «Склад»). */
  labels: Map<string, string>;
  locations: LocationInfo[];
  multiLocation: boolean;
}

export async function loadPlaceLabels(session: OrgSessionContext): Promise<PlaceLabels> {
  const ctx = await loadPlaceContext(session);
  const labels = new Map(ctx.rows.map((r) => [r.id, placeFullLabel(r, ctx.byId, ctx.locations, ctx.multiLocation)] as const));
  return { rows: ctx.rows, labels, locations: ctx.locations, multiLocation: ctx.multiLocation };
}

/** Полная подпись места для строки вещи; место не видно (или его нет) — пусто. */
function placeLabelOf(ctx: PlaceContext, placeId: string): string {
  const p = ctx.byId.get(placeId);
  return p ? placeFullLabel(p, ctx.byId, ctx.locations, ctx.multiLocation) : "";
}

/**
 * Места фирмы деревом и счётчики вещей по местам. Фирма с одной локацией: место-локация
 * в дереве — только если в нём что-то лежит (иначе уровня локации на экране нет).
 */
export const loadPlaces = cache(async (session: OrgSessionContext): Promise<PlacesData> => {
  const supabase = await createClient();
  const [ctx, itemsRes] = await Promise.all([
    loadPlaceContext(session),
    readAll<{ place_id: string; status: string }>((from, to) =>
      supabase
        .from("inventory_items")
        .select("place_id, status")
        .eq("organization_id", inventoryOrgId(session))
        .order("id")
        .range(from, to),
    ),
  ]);
  const counts: PlaceCounts = new Map();
  for (const i of must("place items", itemsRes).data) {
    const c = counts.get(i.place_id) ?? { active: 0, total: 0 };
    c.total += 1;
    if (i.status !== "disposed") c.active += 1;
    counts.set(i.place_id, c);
  }
  const nonEmptyPlaceIds = new Set([...counts].filter(([, c]) => c.total > 0).map(([id]) => id));
  const locationPlaces = ctx.locations.flatMap((l) => {
    const row = ctx.rows.find((r) => r.kind === "location" && r.location_org_id === l.orgId);
    return row ? [{ placeId: row.id, orgId: l.orgId, label: l.label }] : [];
  });
  return { tree: buildPlaceTree(ctx.rows, ctx.locations, { nonEmptyPlaceIds }), counts, locationPlaces };
});

/** Дерево мест плоским списком в порядке экрана, с полной подписью и счётчиками. */
export function placeViews({ tree, counts }: Pick<PlacesData, "tree" | "counts">): PlaceView[] {
  const out: PlaceView[] = [];
  const walk = (nodes: PlaceNode[]) => {
    for (const n of nodes) {
      out.push({
        id: n.id,
        kind: n.kind,
        note: n.note,
        archived_at: n.archived_at,
        location_org_id: n.location_org_id,
        parent_place_id: n.parent_place_id,
        name: n.fullLabel,
        activeItems: counts.get(n.id)?.active ?? 0,
        totalItems: counts.get(n.id)?.total ?? 0,
      });
      walk(n.children);
    }
  };
  walk(tree.roots);
  return out;
}

export const loadRegister = cache(
  async (session: OrgSessionContext, filter: RegisterFilter = {}): Promise<RegisterView> => {
    const orgId = inventoryOrgId(session);
    const supabase = await createClient();
    const [placesData, ctx, itemsRes, openCount, anyItem] = await Promise.all([
      loadPlaces(session),
      loadPlaceContext(session),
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
    // Фильтр по месту-локации включает её комнаты (спек § 5).
    const placeFilter = filter.placeId ? new Set(expandPlaceIds([filter.placeId], ctx.rows)) : null;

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
        placeName: placeLabelOf(ctx, row.place_id),
        inOpenCount,
        belowMinimum: hidden ? false : belowMinimum({ kind: row.kind, status: row.status, quantity, min_quantity }),
      };
    });

    return {
      places: placeViews(placesData),
      tree: placesData.tree,
      items: all.filter(
        (i) => matchesRegisterFilter(i, { ...filter, placeId: null }) && (!placeFilter || placeFilter.has(i.place_id)),
      ),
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

/** Карточка вещи фирмы; `null` — нет такой, она другой фирмы или её место человеку не видно. */
export const loadItem = cache(async (session: OrgSessionContext, id: string): Promise<ItemView | null> => {
  const orgId = inventoryOrgId(session);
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

  const [ctx, eventsRes, linesRes] = await Promise.all([
    loadPlaceContext(session),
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
    // Без фильтра по организации: строки пересчётов до 240 остались на своей локации
    // (печать протокола хранит organization_id), а «Удалить» и Inventursperre должны
    // их видеть. Вещь одна — id уже сужает выборку, видимость решает RLS.
    readAll<LineWithCount>((from, to) =>
      supabase
        .from("inventory_count_lines")
        .select("id, withdrawn_at, same_as_line_id, inventory_counts!inner(id, title, status, blind_stock)")
        .eq("item_id", id)
        .order("id")
        .range(from, to)
        // Строка снимка → один пересчёт (many-to-one): PostgREST отдаёт объект, не массив.
        .overrideTypes<LineWithCount[], { merge: false }>(),
    ),
  ]);

  must("item events", eventsRes);
  const placeRow = ctx.byId.get(item.place_id);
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
    place: placeRow ? { id: placeRow.id, name: placeLabelOf(ctx, placeRow.id), archived_at: placeRow.archived_at } : null,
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
