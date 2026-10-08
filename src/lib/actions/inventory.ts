"use server";

// src/lib/actions/inventory.ts — действия реестра «Инвентаря» (Inventar).
//
// Гард: `requireInventoryEdit` — вход + субъект в организации + право правки
// «Инвентаря» вместе с платёжным барьером (`canEditInventory`; «Все локации» правку
// не закрывает). Второй слой — RLS и функции 241: они сами проверяют, что место
// вещи (и место назначения) человек вправе править, и держат Inventursperre.
//
// Что куда пишется (спек 5.2):
//   • создание — обычный INSERT под RLS: номер (INV-…) и событие `created`
//     ставят триггеры 223;
//   • описание — UPDATE по столбцовому праву, событие `edited` пишет триггер;
//   • место, количество, статус, списание — только функции 224 (журнал, деловая
//     дата, Inventursperre). Их отказы — коды, explainDbError даёт объяснение.
//
// Инвентарь общий на фирму (240): строки — на головной организации, поэтому каждое
// действие сверяет вещь (место) с `inventoryOrgId(session)`, а не с активной
// локацией: вещь другой фирмы человека не трогаем даже по id.
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { itemInputErrorKey } from "@/lib/inventory/error-keys";
import { removeItemFiles } from "@/lib/inventory/files-server";
import { inventoryDbError, requireInventoryEdit } from "@/lib/inventory/require-server";
import {
  cleanOccurredOn,
  cleanPlaceName,
  isStorableNumber,
  itemInputFromRow,
  prepareItemInput,
  prepareItemPatch,
} from "@/lib/inventory/input";
import type { ItemInput } from "@/lib/inventory/logic";
import { inventoryOrgId } from "@/lib/inventory/org";
import { inventoryItemFolder, isItemUploadPath, replacedFilesToRemove } from "@/lib/inventory/paths";
import { assertUploadedObject, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { createClient } from "@/lib/supabase/server";
import { MANUAL_DISPOSAL_REASONS, type InventoryItem, type ManualDisposalReason } from "@/types/inventory";

type Db = Awaited<ReturnType<typeof createClient>>;
type DbErr = { message: string; code?: string; details?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function revalidateInventory() {
  revalidatePath("/inventory", "layout");
}

function requireId(id: unknown): string {
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new ActionError("errRecordGone");
  return id;
}

/** Необязательный текст: пусто → null, длиннее предела — отказ (иначе CHECK 23514 «про даты»). */
function optionalText(v: unknown, max: number): string | null {
  if (v == null) return null;
  if (typeof v !== "string") throw new ActionError("errValueUnsupported");
  const t = v.trim();
  if (t.length > max) throw new ActionError("invErrFieldTooLong");
  return t === "" ? null : t;
}

function occurredOn(v: unknown): string | null {
  const r = cleanOccurredOn(v);
  if (!r.ok) throw new ActionError("errDateInvalid");
  return r.value;
}

/** Вещь фирмы, видимая человеку; иначе — «не найдено» (чужую не выдаём даже по id). */
async function ownItem<T = Pick<InventoryItem, "id">>(
  supabase: Db,
  id: string,
  orgId: string,
  columns = "id",
): Promise<T> {
  const { data } = await supabase
    .from("inventory_items")
    .select(columns)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) throw new ActionError("errRecordGone");
  return data as T;
}

/**
 * Номер занят в фирме (триггер 223 или гонка двух вставок в индекс 23505). Где
 * занят, решаем по видимой строке: вещь видна — «найди её в реестре»; не видна
 * (место в локации, где человек не состоит) — «номер уже занят в фирме», без места.
 */
async function numberTakenError(supabase: Db, orgId: string, number: string, selfId?: string): Promise<ActionError> {
  // В ilike `%`, `_` и `*` — шаблоны: заменяем на одиночный `_` и сверяем точно ниже.
  const pattern = number.replace(/[%_*\\]/g, "_");
  const { data } = await supabase
    .from("inventory_items")
    .select("id, inventory_number")
    .eq("organization_id", orgId)
    .ilike("inventory_number", pattern)
    .limit(20);
  const here = (data ?? []).some(
    (r) => r.id !== selfId && String(r.inventory_number).toLowerCase() === number.toLowerCase(),
  );
  return new ActionError(here ? "invErrNumberTakenHere" : "invErrNumberTakenCompany");
}

/** Номер занят: отказ триггера (все вещи на головной — всегда `number_taken_here`) или гонка в индекс. */
function isNumberTaken(error: DbErr): boolean {
  return (
    (error.code === "23505" && error.message.includes("inventory_items_company_number_key")) ||
    error.message.includes("number_taken_here") ||
    error.message.includes("number_taken_other_location")
  );
}

// ── Вещи ────────────────────────────────────────────────────────────────────

/** Новая вещь. Пустой номер → программа выдаёт `INV-…` (триггер 223). */
export async function createItem(
  input: ItemInput & { place_id: string },
): Promise<{ id: string; inventory_number: string }> {
  const session = await requireInventoryEdit();
  const orgId = inventoryOrgId(session);
  const checked = prepareItemInput(input);
  if (!checked.ok) throw new ActionError(itemInputErrorKey(checked.code));
  const placeId = typeof input?.place_id === "string" && UUID_RE.test(input.place_id) ? input.place_id : null;
  if (!placeId) throw new ActionError("invErrPlaceOtherLocation");
  const v = checked.value;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .insert({
      organization_id: orgId,
      place_id: placeId,
      kind: v.kind,
      name: v.name,
      inventory_number: v.inventory_number,
      category: v.category,
      manufacturer: v.manufacturer,
      model: v.model,
      serial_number: v.serial_number,
      place_detail: v.place_detail,
      condition: v.condition,
      unit: v.unit,
      quantity: v.quantity,
      min_quantity: v.min_quantity,
      purchased_on: v.purchased_on,
      unit_cost_net: v.unit_cost_net,
      supplier: v.supplier,
      invoice_number: v.invoice_number,
      warranty_until: v.warranty_until,
      note: v.note,
      legacy_label: v.legacy_label,
    })
    .select("id, inventory_number")
    .single();
  if (error) {
    if (isNumberTaken(error) && v.inventory_number) {
      throw await numberTakenError(supabase, orgId, v.inventory_number);
    }
    throw inventoryDbError(error);
  }
  revalidateInventory();
  return { id: data.id as string, inventory_number: data.inventory_number as string };
}

/**
 * Правка описания. Присылаются только изменённые поля; проверяются вместе с
 * текущим состоянием. Вид не меняется, количество — приходом/расходом.
 */
export async function updateItem(id: string, input: Partial<ItemInput>): Promise<void> {
  const session = await requireInventoryEdit();
  const orgId = inventoryOrgId(session);
  const itemId = requireId(id);
  const supabase = await createClient();
  const row = await ownItem<InventoryItem>(supabase, itemId, orgId, "*");
  if (row.status === "disposed") throw new ActionError("invErrItemDisposed");

  const patch = prepareItemPatch(itemInputFromRow(row), input ?? {});
  if (!patch.ok) throw new ActionError(itemInputErrorKey(patch.code));
  if (!Object.keys(patch.changes).length) return;

  const { data, error } = await supabase
    .from("inventory_items")
    .update(patch.changes)
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    if (isNumberTaken(error) && patch.changes.inventory_number) {
      throw await numberTakenError(supabase, orgId, patch.changes.inventory_number, itemId);
    }
    throw inventoryDbError(error);
  }
  // Ноль строк без ошибки — отказ политики, а не «сохранено».
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidateInventory();
}

/**
 * Переместить в любое место фирмы, которое человек вправе править (и откуда — тоже):
 * место + уточнение (полка, стол). Смена локации — тоже здесь: журнал запишет «из
 * Potsdam в Berlin» (241).
 */
export async function moveItem(
  id: string,
  placeId: string,
  placeDetail: string | null,
  note: string | null,
  occurredOnDay: string | null,
): Promise<void> {
  const session = await requireInventoryEdit();
  const itemId = requireId(id);
  const supabase = await createClient();
  await ownItem(supabase, itemId, inventoryOrgId(session));
  const { error } = await supabase.rpc("inventory_move_item", {
    p_item: itemId,
    p_place: requireId(placeId),
    p_place_detail: optionalText(placeDetail, 80),
    p_note: optionalText(note, 1000),
    p_occurred_on: occurredOn(occurredOnDay),
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

/**
 * Приход / расход / поправка остатка вещи по количеству. У `correct` `qty` —
 * новый остаток, а `note` — обязательная причина. Возвращает остаток после.
 */
export async function bookQuantity(
  id: string,
  kind: "in" | "out" | "correct",
  qty: number,
  occurredOnDay: string | null,
  note: string | null,
): Promise<number> {
  const session = await requireInventoryEdit();
  const itemId = requireId(id);
  if (kind !== "in" && kind !== "out" && kind !== "correct") throw new ActionError("errValueUnsupported");
  if (!isStorableNumber(qty)) throw new ActionError("invErrQuantityInvalid");
  if (qty < 0) throw new ActionError("invErrQuantityNegative");
  // Причина поправки ложится в `reason` события (≤ 500), заметка прихода — в `note`.
  const text = optionalText(note, kind === "correct" ? 500 : 1000);
  if (kind === "correct" && !text) throw new ActionError("invErrReasonMissing");
  const supabase = await createClient();
  await ownItem(supabase, itemId, inventoryOrgId(session));
  const { data, error } = await supabase.rpc("inventory_book_quantity", {
    p_item: itemId,
    p_kind: kind,
    p_qty: qty,
    p_occurred_on: occurredOn(occurredOnDay),
    p_note: text,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
  return Number(data);
}

/** «Пропала» (`missing = true`) / «Нашлась» (`false`). */
export async function setMissing(
  id: string,
  missing: boolean,
  note: string | null,
  occurredOnDay: string | null,
): Promise<void> {
  const session = await requireInventoryEdit();
  const itemId = requireId(id);
  const supabase = await createClient();
  await ownItem(supabase, itemId, inventoryOrgId(session));
  const { error } = await supabase.rpc("inventory_set_missing", {
    p_item: itemId,
    p_missing: missing === true,
    p_note: optionalText(note, 1000),
    p_occurred_on: occurredOn(occurredOnDay),
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

/** Списать (Ausmusterung): причина, дата, заметка, выручка нетто. Номер не освобождается. */
export async function disposeItem(
  id: string,
  reason: ManualDisposalReason,
  on: string | null,
  note: string | null,
  proceeds: number | null,
): Promise<void> {
  const session = await requireInventoryEdit();
  const itemId = requireId(id);
  // `transferred` ставит только функция передачи (238): из формы списания причина недоступна.
  if (!MANUAL_DISPOSAL_REASONS.includes(reason)) throw new ActionError("invErrReasonMissing");
  if (proceeds != null) {
    if (!isStorableNumber(proceeds)) throw new ActionError("invErrQuantityInvalid");
    if (proceeds < 0) throw new ActionError("invErrCostNegative");
  }
  const supabase = await createClient();
  await ownItem(supabase, itemId, inventoryOrgId(session));
  const { error } = await supabase.rpc("inventory_dispose_item", {
    p_item: itemId,
    p_reason: reason,
    p_on: occurredOn(on),
    p_note: optionalText(note, 500),
    p_proceeds: proceeds ?? null,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

/** Вернуть списанную в реестр — с причиной. `placeId` нужен, если старое место в архиве. */
export async function restoreItem(id: string, reason: string, placeId: string | null): Promise<void> {
  const session = await requireInventoryEdit();
  const itemId = requireId(id);
  const why = optionalText(reason, 500);
  if (!why) throw new ActionError("invErrReasonMissing");
  const supabase = await createClient();
  await ownItem(supabase, itemId, inventoryOrgId(session));
  const { error } = await supabase.rpc("inventory_restore_item", {
    p_item: itemId,
    p_reason: why,
    p_place: placeId ? requireId(placeId) : null,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

/**
 * Удалить вещь, заведённую по ошибке (без движений и пересчётов). Иначе база
 * отказывает `item_has_history` — вместо удаления «Списать». После удаления
 * фото и чек снимаются служебным ключом: строки, которая на них ссылалась, нет.
 */
export async function deleteItem(id: string): Promise<void> {
  const session = await requireInventoryEdit();
  const orgId = inventoryOrgId(session);
  const itemId = requireId(id);
  const supabase = await createClient();
  const row = await ownItem<Pick<InventoryItem, "id" | "photo_path" | "receipt_path">>(
    supabase,
    itemId,
    orgId,
    "id, photo_path, receipt_path",
  );
  const { error } = await supabase.rpc("inventory_delete_item", { p_item: itemId });
  if (error) throw inventoryDbError(error);
  // Вещи уже нет — сбой уборки не делает удаление неудачным, но и молча не теряется.
  const files = [row.photo_path, row.receipt_path].map((p) => p?.split("/")[0]).filter(Boolean) as string[];
  try {
    const { error: rmError } = await removeItemFiles(session.organization, itemId, [row.photo_path, row.receipt_path], [
      orgId,
      ...files,
    ]);
    if (rmError) console.error("[inventory] files of deleted item not removed:", itemId, rmError);
  } catch (e) {
    console.error("[inventory] files of deleted item not removed:", itemId, e instanceof Error ? e.message : e);
  }
  revalidateInventory();
}

/**
 * Фото или чек вещи: путь объекта, который браузер уже положил в папку вещи под
 * головной организацией (`direct-upload.ts`, цель `inventory_file`). Старая папка
 * локации (файлы до 240) годится только для пути, уже записанного в строке, — то же
 * значение повторно ничего не меняет. `null` — убрать файл из карточки.
 * Прежнее фото снимается служебным ключом после записи; прежний чек остаётся в
 * хранилище — это документ покупки, и событие `edited` журнала ссылается на него.
 */
export async function setItemFile(id: string, slot: "photo" | "receipt", path: string | null): Promise<void> {
  const session = await requireInventoryEdit();
  const orgId = inventoryOrgId(session);
  const itemId = requireId(id);
  if (slot !== "photo" && slot !== "receipt") throw new ActionError("errValueUnsupported");
  const column = slot === "photo" ? "photo_path" : "receipt_path";
  const supabase = await createClient();
  const row = await ownItem<Pick<InventoryItem, "id" | "status" | "photo_path" | "receipt_path">>(
    supabase,
    itemId,
    orgId,
    "id, status, photo_path, receipt_path",
  );
  if (row.status === "disposed") throw new ActionError("invErrItemDisposed");
  const next = path ? String(path).trim() : null;
  const prev = row[column];
  // Тот же путь, что уже в строке (в т. ч. старый под локацией), — менять нечего.
  if (next === prev) return;
  // Путь из другой колонки (чек в фото или наоборот) — отказ: следующая замена фото
  // сняла бы файл, на который ссылается чек и журнал (Beleg хранят 10 лет).
  const other = slot === "photo" ? row.receipt_path : row.photo_path;
  if (next && next === other) throw new ActionError("Forbidden");
  if (next) {
    if (!isItemUploadPath(orgId, next, itemId)) throw new ActionError("Forbidden");
    await assertUploadedObject(next, inventoryItemFolder(orgId, itemId), {
      accept: slot === "photo" ? "image" : "image_or_pdf",
    });
  }
  const { data, error } = await supabase
    .from("inventory_items")
    .update({ [column]: next })
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .select("id");
  if (error || !data?.length) {
    // Убираем только свежую загрузку: тот же путь, присланный повторно, — уже
    // сохранённый файл строки, его не трогаем.
    if (next && next !== prev) await removeUploadedObject(next);
    if (error) throw inventoryDbError(error);
    throw new ActionError("errNoRightsHere");
  }
  // Чек (Beleg) не удаляется никогда — журнал ссылается на прежний (R8); фото — снимается.
  const stale = replacedFilesToRemove(slot, prev, next);
  if (stale.length) {
    const { error: rmError } = await removeItemFiles(session.organization, itemId, stale);
    if (rmError) console.error("[inventory] old photo not removed:", itemId, rmError);
  }
  revalidateInventory();
}

/**
 * «Наклейки наклеены» (или снять отметку): ставит человек кнопкой после печати,
 * а не создание PDF — принтер мог зажевать лист. Списанные пропускаются (страж
 * 223 замораживает их целиком). Возвращает число отмеченных вещей.
 */
export async function markLabelsApplied(ids: string[], applied: boolean): Promise<number> {
  const session = await requireInventoryEdit();
  const orgId = inventoryOrgId(session);
  const unique = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === "string" && UUID_RE.test(x)))];
  if (!unique.length) return 0;
  const supabase = await createClient();
  const stamp = applied ? new Date().toISOString() : null;
  let updated = 0;
  // Пачками: длинный список id в URL PostgREST упирается в предел строки запроса.
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase
      .from("inventory_items")
      .update({ label_applied_at: stamp })
      .in("id", unique.slice(i, i + 100))
      .eq("organization_id", orgId)
      .neq("status", "disposed")
      .select("id");
    if (error) throw inventoryDbError(error);
    updated += data?.length ?? 0;
  }
  revalidateInventory();
  return updated;
}

// ── Места ───────────────────────────────────────────────────────────────────

export type NewPlaceInput = {
  kind: "room" | "shared";
  /** Место-локация комнаты; не задано — место-локация активной локации сессии. */
  parentPlaceId?: string;
  name: string;
  note?: string;
};

/**
 * Новое место фирмы — со страницы мест, из формы вещи и с экрана счёта. Комната —
 * внутри места-локации, общее место — верхнего уровня без локации. Место-локацию
 * руками не завести: её создаёт база вместе с локацией (240). Локацию комнате ставит
 * страж 241 от родителя — клиенту колонка `location_org_id` не выдана (grant 240), он
 * же отказывает, если родитель не место-локация (`place_parent_invalid`). Видимость
 * решает RLS: комнату можно завести только в локации, где человек состоит.
 */
export async function createPlace(input: NewPlaceInput): Promise<{ id: string }> {
  const session = await requireInventoryEdit();
  const headId = inventoryOrgId(session);
  const kind = input?.kind;
  if (kind !== "room" && kind !== "shared") throw new ActionError("errValueUnsupported");
  const clean = cleanPlaceName(input?.name);
  if (!clean) throw new ActionError("invErrPlaceNameInvalid");
  const note = optionalText(input?.note, 500);
  const supabase = await createClient();

  let parentId: string | null = null;
  if (kind === "room") {
    if (input.parentPlaceId != null) {
      parentId = requireId(input.parentPlaceId);
    } else {
      // Без родителя — место-локация активной локации (фирма с одной локацией: «Добавить место»).
      const { data, error } = await supabase
        .from("inventory_places")
        .select("id")
        .eq("organization_id", headId)
        .eq("kind", "location")
        .eq("location_org_id", session.organization.id)
        .maybeSingle();
      if (error) throw inventoryDbError(error);
      // Места-локации не видно — человек в этой локации не состоит или права нет.
      if (!data) throw new ActionError("errNoRightsHere");
      parentId = (data as { id: string }).id;
    }
  }

  const { data, error } = await supabase
    .from("inventory_places")
    .insert({ organization_id: headId, kind, parent_place_id: parentId, name: clean, note })
    .select("id")
    .single();
  if (error) throw inventoryDbError(error);
  revalidateInventory();
  return { id: data.id as string };
}

/**
 * «Изменить, где место» (спек § 4): комната → общее место, общее место → комната
 * выбранной локации, комната → комната другой локации; вещи едут вместе с местом,
 * каждой не списанной — событие `moved` (функция 241). Место-локацию переложить
 * нельзя (`place_is_location`); место или цель в открытом пересчёте —
 * `place_in_count`; имя занято в новом родителе — `place_name_taken`.
 */
export async function relocatePlace(
  placeId: string,
  target: { kind: "shared" } | { kind: "room"; locationOrgId: string },
): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(placeId);
  const kind = target?.kind;
  if (kind !== "room" && kind !== "shared") throw new ActionError("errValueUnsupported");
  const locationOrg = kind === "room" ? requireId((target as { locationOrgId: unknown }).locationOrgId) : null;
  const supabase = await createClient();
  // Место — этой фирмы: функция берёт фирму из самого места и пустила бы место другой
  // фирмы человека (с её подпиской «только чтение») по id из сессии фирмы A.
  const { data: own, error: ownError } = await supabase
    .from("inventory_places")
    .select("id")
    .eq("id", id)
    .eq("organization_id", inventoryOrgId(session))
    .maybeSingle();
  if (ownError) throw inventoryDbError(ownError);
  if (!own) throw new ActionError("errRecordGone");
  const { error } = await supabase.rpc("inventory_relocate_place", {
    p_place: id,
    p_kind: kind,
    p_location_org: locationOrg,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

export async function renamePlace(id: string, name: string): Promise<void> {
  const session = await requireInventoryEdit();
  const placeId = requireId(id);
  const clean = cleanPlaceName(name);
  if (!clean) throw new ActionError("invErrPlaceNameInvalid");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_places")
    .update({ name: clean })
    .eq("id", placeId)
    .eq("organization_id", inventoryOrgId(session))
    .select("id");
  if (error) throw inventoryDbError(error);
  if (!data?.length) throw new ActionError("errRecordGone");
  revalidateInventory();
}

/** В архив — только пустое место (списанные не держат) и не из рамки открытого пересчёта. */
export async function archivePlace(id: string): Promise<void> {
  await setPlaceArchived(id, true);
}

/** Вернуть место из архива (обратный путь ошибки «отправил не то»). */
export async function unarchivePlace(id: string): Promise<void> {
  await setPlaceArchived(id, false);
}

async function setPlaceArchived(id: string, archived: boolean): Promise<void> {
  const session = await requireInventoryEdit();
  const placeId = requireId(id);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_places")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", placeId)
    .eq("organization_id", inventoryOrgId(session))
    .select("id");
  if (error) throw inventoryDbError(error);
  if (!data?.length) throw new ActionError("errRecordGone");
  revalidateInventory();
}

/**
 * Удалить место, заведённое по ошибке: только пока на него никто не ссылается.
 * Вещи (и списанные) — `place_not_empty`; место из протокола пересчёта держит
 * внешний ключ (23503) — его в архив, а не удалять.
 */
export async function deletePlace(id: string): Promise<void> {
  const session = await requireInventoryEdit();
  const placeId = requireId(id);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_places")
    .delete()
    .eq("id", placeId)
    .eq("organization_id", inventoryOrgId(session))
    .select("id");
  if (error) {
    if (error.code === "23503") {
      console.error("[inventory]", error.message);
      throw new ActionError("invErrPlaceInUse");
    }
    throw inventoryDbError(error);
  }
  if (!data?.length) throw new ActionError("errRecordGone");
  revalidateInventory();
}
