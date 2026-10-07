// Чтения пересчёта «Инвентаря» (Inventur): список и один пересчёт со строками,
// отметками и подписями. Пользовательский клиент — права решает RLS 223
// (member_org_ids ∩ module_org_ids('inventory')); строки и отметки — растущие
// таблицы, только постранично через readAll.
//
// Слепой счёт (спек 6.3, п. 2): на экране счёта (`forCounter`) у пересчёта с
// `blind_stock` «должно быть» вещей по количеству не попадает даже в данные
// страницы — столбцы `expected_qty` (и выдающие его `counted_qty`/`difference`
// итога) у строк `stock` не выбираются вовсе. Видит их только экран проверки.
import "server-only";
import { cache } from "react";
import { hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type {
  InventoryCount,
  InventoryCountEntry,
  InventoryCountLine,
  InventoryCountSignature,
} from "@/types/inventory";

/** Пересчёт в списке `/inventory/counts`. */
export type CountListItem = Pick<
  InventoryCount,
  | "id" | "count_no" | "title" | "method" | "reference_date" | "place_ids" | "blind_stock" | "status"
  | "snapshot_on" | "started_at" | "started_by_name" | "leader_name" | "closed_at" | "annulled_at" | "annul_reason"
>;

/**
 * Строка пересчёта. При скрытом «должно быть» у строки `stock` ключей
 * `expected_qty`, `counted_qty` и `difference` нет вовсе (не null — отсутствуют).
 */
export type CountLineView = Omit<InventoryCountLine, "expected_qty" | "counted_qty" | "difference"> &
  Partial<Pick<InventoryCountLine, "expected_qty" | "counted_qty" | "difference">>;

export interface CountPlace {
  id: string;
  name: string;
  archived_at: string | null;
}

/** Считающий — по отметкам: аккаунт (или null, если удалён) и имя снимком. */
export interface CountCounter {
  userId: string | null;
  name: string;
}

export interface CountView {
  count: InventoryCount;
  /** По номеру строки. */
  lines: CountLineView[];
  /** Все отметки, и заменённые, по серверному времени (created_at, id). */
  entries: InventoryCountEntry[];
  /** Все подписи, и отменённые, по времени. */
  signatures: InventoryCountSignature[];
  /** Все места локации, архивные тоже (подписи старых строк и «в другом месте»). */
  places: CountPlace[];
  /** Кто отмечал — для подписей считающих; по первой отметке. */
  counters: CountCounter[];
  /** «Должно быть» у вещей по количеству скрыто слепым счётом. */
  expectedHidden: boolean;
  /** В хэш-журнале есть печать (`sealed`). У закрытого без неё — «Поставить печать». */
  sealed: boolean;
}

const COUNT_LIST_COLUMNS =
  "id, count_no, title, method, reference_date, place_ids, blind_stock, status, snapshot_on, started_at, started_by_name, leader_name, closed_at, annulled_at, annul_reason";

const LINE_BASE_COLUMNS =
  "id, organization_id, count_id, line_no, item_id, source, item_kind, inventory_number, item_name, serial_number, unit, place_id, place_name, place_detail, expected_status, difference_reason, resolution_note, apply_move, withdrawn_at, withdrawn_by, withdrawn_reason, same_as_line_id, result, created_at";
const LINE_QTY_COLUMNS = "expected_qty, counted_qty, difference";

const ENTRY_COLUMNS =
  "id, organization_id, count_id, line_id, counted_qty, found_place_id, found_place_name, condition, note, is_recount, correction_reason, counted_by, counter_name, device_recorded_at, created_at";

const SIGNATURE_COLUMNS =
  "id, organization_id, count_id, role, signer_user_id, captured_by, signer_name, signature_path, signed_at, status, unable_reason, voided_at, voided_by, void_reason, created_at";

/** Сбой чтения не прячем: пустой протокол вместо ошибки соврал бы (как `must` в query.ts). */
function must<T>(what: string, res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(`inventory count ${what}: ${res.error.message}`);
  return res.data;
}

/** Пересчёты активной локации, новые сверху. */
export async function loadCounts(session: OrgSessionContext): Promise<CountListItem[]> {
  if (!hasModuleAccess(session, "inventory")) return [];
  return loadCountsCached(session.organization.id);
}

const loadCountsCached = cache(async (orgId: string): Promise<CountListItem[]> => {
  const supabase = await createClient();
  const res = await readAll<CountListItem>((a, b) =>
    supabase
      .from("inventory_counts")
      .select(COUNT_LIST_COLUMNS)
      .eq("organization_id", orgId)
      .order("started_at", { ascending: false })
      .order("id")
      .range(a, b),
  );
  return must("list", res);
});

/**
 * Один пересчёт активной локации или null (нет такого, не виден, нет права).
 * `forCounter` — экран счёта: при `blind_stock` «должно быть» у вещей по
 * количеству не выбирается из базы вовсе.
 */
export async function loadCount(
  session: OrgSessionContext,
  id: string,
  opts: { forCounter: boolean },
): Promise<CountView | null> {
  if (!hasModuleAccess(session, "inventory")) return null;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return loadCountCached(session.organization.id, id, Boolean(opts?.forCounter));
}

const loadCountCached = cache(async (orgId: string, id: string, forCounter: boolean): Promise<CountView | null> => {
  const supabase = await createClient();
  const head = await supabase
    .from("inventory_counts")
    .select("*")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const count = must("head", head) as InventoryCount | null;
  if (!count) return null;

  const expectedHidden = forCounter && count.blind_stock;
  // Столбцы — строкой по условию, поэтому тип ответа задаём сами.
  type LinePage = PromiseLike<{ data: CountLineView[] | null; error: { message: string } | null }>;
  const lineQuery = (columns: string, kinds: ("piece" | "stock")[]) => (a: number, b: number) =>
    supabase
      .from("inventory_count_lines")
      .select(columns)
      .eq("count_id", id)
      .eq("organization_id", orgId)
      .in("item_kind", kinds)
      .order("line_no")
      .range(a, b) as unknown as LinePage;

  const [linesA, linesB, entries, signatures, places, seal] = await Promise.all([
    // Слепой счёт: штучные — полностью, по количеству — без столбцов количества.
    expectedHidden
      ? readAll<CountLineView>(lineQuery(`${LINE_BASE_COLUMNS}, ${LINE_QTY_COLUMNS}`, ["piece"]))
      : readAll<CountLineView>(lineQuery(`${LINE_BASE_COLUMNS}, ${LINE_QTY_COLUMNS}`, ["piece", "stock"])),
    expectedHidden
      ? readAll<CountLineView>(lineQuery(LINE_BASE_COLUMNS, ["stock"]))
      : Promise.resolve({ data: [] as CountLineView[], error: null }),
    readAll<InventoryCountEntry>((a, b) =>
      supabase
        .from("inventory_count_entries")
        .select(ENTRY_COLUMNS)
        .eq("count_id", id)
        .eq("organization_id", orgId)
        .order("created_at")
        .order("id")
        .range(a, b),
    ),
    readAll<InventoryCountSignature>((a, b) =>
      supabase
        .from("inventory_count_signatures")
        .select(SIGNATURE_COLUMNS)
        .eq("count_id", id)
        .eq("organization_id", orgId)
        .order("created_at")
        .order("id")
        .range(a, b),
    ),
    readAll<CountPlace>((a, b) =>
      supabase
        .from("inventory_places")
        .select("id, name, archived_at")
        .eq("organization_id", orgId)
        .order("name")
        .order("id")
        .range(a, b),
    ),
    supabase
      .from("inventory_count_report_hashes")
      .select("id")
      .eq("count_id", id)
      .eq("organization_id", orgId)
      .eq("kind", "sealed")
      .limit(1),
  ]);

  const lines = [...must("lines", linesA), ...must("lines", linesB)].sort((x, y) => x.line_no - y.line_no);
  const entryRows = must("entries", entries);
  const counters: CountCounter[] = [];
  const seen = new Set<string>();
  for (const e of entryRows) {
    const key = e.counted_by ?? `name:${e.counter_name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counters.push({ userId: e.counted_by, name: e.counter_name });
  }

  return {
    count,
    lines,
    entries: entryRows,
    signatures: must("signatures", signatures),
    places: must("places", places),
    counters,
    expectedHidden,
    sealed: (must("seal", seal) ?? []).length > 0,
  };
});

/**
 * Вещи, заведённые этим пересчётом (обход): «заведено» или «нашлась» у строки
 * обхода зависит от этого (событие `created` со ссылкой на пересчёт; CountView
 * его не несёт). Сбой чтения — ошибка, а не «пусто».
 */
export async function itemsCreatedByCount(session: OrgSessionContext, countId: string): Promise<Set<string>> {
  const supabase = await createClient();
  const res = await readAll<{ item_id: string }>((a, b) =>
    supabase
      .from("inventory_events")
      .select("item_id")
      .eq("organization_id", session.organization.id)
      .eq("count_id", countId)
      .eq("kind", "created")
      .order("created_at")
      .order("id")
      .range(a, b),
  );
  if (res.error) throw new Error(`inventory count created events: ${res.error.message}`);
  return new Set((res.data ?? []).map((r) => r.item_id));
}

/**
 * Какие из вещей уже с наклеенной лентой (`label_applied_at`): для предупреждения
 * при удалении дубля (решение 2а). Идёт пачками по id — длина адреса ограничена.
 * Чтение вспомогательное: сбой пишется в лог и даёт пустое множество (без
 * предупреждения про наклейку), а экран закрытия пересчёта всё равно открывается.
 */
export async function itemsWithLabelApplied(session: OrgSessionContext, itemIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (itemIds.length === 0) return out;
  const supabase = await createClient();
  const CHUNK = 100;
  for (let i = 0; i < itemIds.length; i += CHUNK) {
    const chunk = itemIds.slice(i, i + CHUNK);
    const res = await readAll<{ id: string }>((a, b) =>
      supabase
        .from("inventory_items")
        .select("id")
        .eq("organization_id", session.organization.id)
        .in("id", chunk)
        .not("label_applied_at", "is", null)
        .order("id")
        .range(a, b),
    );
    if (res.error) {
      console.error("[inventory] items label mark:", res.error.message);
      return new Set();
    }
    for (const r of res.data ?? []) out.add(r.id);
  }
  return out;
}
