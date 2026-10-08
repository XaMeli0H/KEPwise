"use server";

// src/lib/actions/inventory-counts.ts — действия пересчёта «Инвентаря» (Inventur):
// старт, отметки, исправления обхода, решения руководителя, подписи, закрытие
// с печатью, аннулирование (спек 6.3).
//
// Гард: `requireInventoryEdit` (src/lib/inventory/require-server.ts) — вход,
// субъект в организации, правка «Инвентаря» и платёжный барьер. Второй слой —
// функции 242: всё пишут они (таблицы пересчёта у клиента только на чтение),
// проверяют роль (считающий — место строки, руководитель — все места пересчёта) и
// отказывают сеансу поддержки (`support_session_forbidden`: протокол ведут только люди
// фирмы).
//
// Пересчёт фирмы лежит на голове, старый (до 240) — на своей локации. Каждое действие
// сначала убеждается, что пересчёт (строка, подпись) — этой фирмы сессии (голова или
// локация человека): функции 242 пустили бы и в другую фирму, где у человека есть
// правка, а экран всегда работает в своей. Организация пересчёта — его собственная:
// подписи и печать идут в её папку и журнал.
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import type { OrgSessionContext } from "@/lib/auth/session";
import { countOrgIds } from "@/lib/inventory/count-query";
import { removeItemFiles } from "@/lib/inventory/files-server";
import { loadCountScreenData, type CountScreenData } from "@/lib/inventory/count-screen-data";
import { inventoryOrgId } from "@/lib/inventory/org";
import { cleanOccurredOn, isStorableNumber } from "@/lib/inventory/input";
import { inventoryDbError, requireInventoryEdit } from "@/lib/inventory/require-server";
import {
  inventurSignatureFolder,
  recordInventorySeal,
  removeUnreferencedCountSignature,
  sealedInventoryHash,
} from "@/lib/inventory/seal-server";
import { uploadSignature } from "@/lib/signatures/upload-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  COUNT_METHODS,
  DIFFERENCE_REASONS,
  ITEM_CONDITIONS,
  ITEM_KINDS,
  ITEM_UNITS,
  type CountMethod,
  type CountStatus,
  type DifferenceReason,
  type ItemCondition,
  type ItemKind,
  type ItemUnit,
  type LineResult,
  type SignatureRole,
} from "@/types/inventory";

type Db = Awaited<ReturnType<typeof createClient>>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN: CountStatus[] = ["counting", "review"];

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

/** Обязательная причина (≤ max): пусто → `invErrReasonMissing`. */
function requiredReason(v: unknown, max = 500): string {
  const t = optionalText(v, max);
  if (!t) throw new ActionError("invErrReasonMissing");
  return t;
}

function oneOf<T extends string>(v: unknown, list: readonly T[]): T {
  if (typeof v !== "string" || !(list as readonly string[]).includes(v)) throw new ActionError("errValueUnsupported");
  return v as T;
}

function quantity(v: unknown): number {
  if (!isStorableNumber(v)) throw new ActionError("invErrQuantityInvalid");
  if (v < 0) throw new ActionError("invErrQuantityNegative");
  return v;
}

/**
 * Протокол пересчёта ведут только люди фирмы (R4/R6): сеанс поддержки
 * платформы не подписывает, не закрывает, не ставит печать и не переносит
 * вещи в пересчёт. База держит это сама (`direct` в 224, политика бакета), но
 * печать пишется служебным ключом и перенос просит лишь `edit` — поэтому
 * отказ здесь, до записи, и одним понятным текстом.
 */
function requireDirectMember(session: OrgSessionContext): void {
  if (!session.membership) throw new ActionError("invErrSupportSession");
}

type OwnCount = { id: string; status: CountStatus; organization_id: string };

/** Пересчёт этой фирмы (голова или локация человека); иначе — «не найдено» (чужой не выдаём даже по id). */
async function ownCount(supabase: Db, id: string, session: OrgSessionContext): Promise<OwnCount> {
  const { data } = await supabase
    .from("inventory_counts")
    .select("id, status, organization_id")
    .eq("id", id)
    .in("organization_id", countOrgIds(session))
    .maybeSingle();
  if (!data) throw new ActionError("errRecordGone");
  return data as OwnCount;
}

/** Строка пересчёта этой фирмы. Невидимая (место строки человеку не видно) — «не найдено». */
async function ownLine(
  supabase: Db,
  id: string,
  session: OrgSessionContext,
): Promise<{ id: string; count_id: string; item_id: string | null }> {
  const { data } = await supabase
    .from("inventory_count_lines")
    .select("id, count_id, item_id")
    .eq("id", id)
    .in("organization_id", countOrgIds(session))
    .maybeSingle();
  if (!data) throw new ActionError("errRecordGone");
  return data as { id: string; count_id: string; item_id: string | null };
}

type ItemFiles = {
  id: string;
  photo_path: string | null;
  receipt_path: string | null;
  /** Наклейка на вещь уже наклеена (для сброса отметки у оставшейся вещи, «это та же вещь»). */
  label_applied_at: string | null;
};

async function itemFiles(supabase: Db, itemId: string | null, session: OrgSessionContext): Promise<ItemFiles | null> {
  if (!itemId) return null;
  const { data } = await supabase
    .from("inventory_items")
    .select("id, photo_path, receipt_path, label_applied_at")
    .eq("id", itemId)
    .eq("organization_id", inventoryOrgId(session))
    .maybeSingle();
  return (data as ItemFiles | null) ?? null;
}

/**
 * Вещь, добавленную при обходе, база удаляет сама («добавлено по ошибке», «это
 * та же вещь»), а её файлы остаются в хранилище. Проверяем, что вещи правда
 * больше нет, и снимаем фото/чек служебным ключом. Сбой чтения — ничего не
 * трогаем: лучше сирота, чем стёртый файл живой вещи.
 */
async function removeFilesIfItemGone(session: OrgSessionContext, before: ItemFiles | null): Promise<boolean> {
  if (!before) return false;
  // Служебным ключом и по одному id (в любой локации): ноль строк под RLS —
  // это «не вижу», а не «удалена»; вещь, живая где угодно, файлы сохраняет.
  let exists: boolean;
  try {
    const { data, error } = await createAdminClient()
      .from("inventory_items")
      .select("id")
      .eq("id", before.id)
      .maybeSingle();
    if (error) return false;
    exists = Boolean(data);
  } catch {
    return false;
  }
  if (exists) return false;
  // Файлы вещей — под головой (240); старые пути (префикс депо) берутся из самих путей.
  const orgId = inventoryOrgId(session);
  const prefixes = [before.photo_path, before.receipt_path].map((p) => p?.split("/")[0]).filter(Boolean) as string[];
  try {
    const { error: rmError } = await removeItemFiles(
      session.organization,
      before.id,
      [before.photo_path, before.receipt_path],
      [orgId, ...prefixes],
    );
    if (rmError) console.error("[inventory] files of withdrawn item not removed:", before.id, rmError);
  } catch (e) {
    console.error("[inventory] files of withdrawn item not removed:", before.id, e instanceof Error ? e.message : e);
  }
  return true;
}

// ── Старт и ход пересчёта ───────────────────────────────────────────────────

export interface StartCountInput {
  /** Пусто — база назовёт «Inventur N». */
  title: string;
  method: CountMethod;
  /** Дата отчёта «ГГГГ-ММ-ДД»; null — сегодня в поясе фирмы. */
  referenceDate: string | null;
  /**
   * Места пересчёта — развёрнутые (`expandPlaceIds`: место-локация с комнатами). Пусто
   * нельзя: у пересчёта фирмы рамка обязательна (`places_required`).
   */
  placeIds: string[];
  /** Слепой счёт для вещей по количеству. */
  blind: boolean;
  /** Указание считающим (Zähleranweisung). */
  instruction: string;
}

/** Начать пересчёт фирмы: снимок выбранных мест и Inventursperre. Открытый в фирме один (`invErrCountOpen`). */
export async function startCount(input: StartCountInput): Promise<{ id: string }> {
  const session = await requireInventoryEdit();
  const method = oneOf(input?.method, COUNT_METHODS);
  const day = cleanOccurredOn(input.referenceDate);
  if (!day.ok) throw new ActionError("errDateInvalid");
  if (!Array.isArray(input.placeIds)) throw new ActionError("errValueUnsupported");
  const places = [...new Set(input.placeIds.map(requireId))];
  if (!places.length) throw new ActionError("invErrPlacesRequired");
  if (typeof input.blind !== "boolean") throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inventory_start_count", {
    p_org: inventoryOrgId(session),
    p_title: optionalText(input.title, 120),
    p_method: method,
    p_reference_date: day.value,
    p_place_ids: places,
    p_blind: input.blind,
    p_instruction: optionalText(input.instruction, 4000) ?? "",
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
  return { id: String(data) };
}

export interface RecordEntryInput {
  countId: string;
  /** id отметки от клиента: повтор из очереди не создаёт дубля. */
  entryId: string;
  lineId: string;
  /** Штучная — 0 или 1; по количеству — найденное число. */
  qty: number;
  /** «В другом месте» / «найдено здесь»; null — на своём месте. */
  foundPlaceId: string | null;
  condition: string | null;
  /** В проверке (`review`) обязательна — это причина поправки. */
  note: string;
  isRecount: boolean;
  /** Время устройства (ISO) — только для справки. */
  deviceAt: string;
}

/** Отметка считающего. Повтор того же `entryId` — `duplicate: true`, без второй строки. */
export async function recordEntry(input: RecordEntryInput): Promise<{ lineId: string; duplicate: boolean }> {
  const session = await requireInventoryEdit();
  const countId = requireId(input?.countId);
  const entryId = requireId(input.entryId);
  const lineId = requireId(input.lineId);
  const qty = quantity(input.qty);
  const foundPlace = input.foundPlaceId == null ? null : requireId(input.foundPlaceId);
  const condition = input.condition == null ? null : oneOf<ItemCondition>(input.condition, ITEM_CONDITIONS);
  if (typeof input.isRecount !== "boolean") throw new ActionError("errValueUnsupported");
  const deviceMs = typeof input.deviceAt === "string" ? Date.parse(input.deviceAt) : Number.NaN;
  const supabase = await createClient();
  await ownCount(supabase, countId, session);
  const { data, error } = await supabase.rpc("inventory_record_entry", {
    p_count: countId,
    p_entry_id: entryId,
    p_line: lineId,
    p_qty: qty,
    p_found_place: foundPlace,
    p_condition: condition,
    p_note: optionalText(input.note, 500),
    p_is_recount: input.isRecount,
    p_device_at: Number.isNaN(deviceMs) ? null : new Date(deviceMs).toISOString(),
  });
  if (error) throw inventoryDbError(error);
  const r = (data ?? {}) as { line_id?: string; duplicate?: boolean };
  // Без revalidatePath: он отдал бы в ответ на КАЖДОЕ нажатие полный рендер
  // экрана счёта (сессия + все строки и отметки), а очередь из подвала — N таких
  // рендеров подряд. Экран обновляется сам: после отправки (с задержкой) и раз в 15 с.
  return { lineId: String(r.line_id ?? lineId), duplicate: Boolean(r.duplicate) };
}

/**
 * Свежие данные экрана счёта (прогресс, чужие отметки, статус). Экран зовёт его
 * раз в 15 с и после отправки отметки вместо `router.refresh()`: тот при обрыве
 * связи откатывается на полную загрузку страницы, и счёт в подвале сменяется
 * страницей «Нет соединения» (C2). Пересчёт закрыт или пропал — `null`.
 */
export async function refreshCountScreen(countId: string): Promise<CountScreenData | null> {
  const session = await requireInventoryEdit();
  return loadCountScreenData(session, requireId(countId));
}

export interface AddItemDuringCountInput {
  countId: string;
  /** id новой вещи от клиента: повтор не заводит вторую. */
  itemId: string;
  kind: ItemKind;
  name: string;
  /** Пусто — номер выдаст программа (INV-…). */
  number: string;
  /** По количеству — найденное число; у штучной база ставит 1. */
  qty: number;
  unit: ItemUnit;
  placeId: string;
}

/**
 * Номер принадлежит вещи, которая лежит вне мест пересчёта (`elsewhere`): `placeLabel` —
 * полная подпись её места, если человек его видит, иначе null (место не называем);
 * `canMove` — её можно «перенести сюда» (не списана, место правится, не заперта).
 */
export type AddItemDuringCountResult =
  | { itemId: string; lineId: string; duplicate: boolean }
  | { elsewhere: { itemId: string; placeLabel: string | null; canMove: boolean } };

function addInput(input: AddItemDuringCountInput) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (!name) throw new ActionError("invErrNameRequired");
  if (name.length > 120) throw new ActionError("invErrNameTooLong");
  if (input.number != null && typeof input.number !== "string") throw new ActionError("errValueUnsupported");
  const number = (input.number ?? "").trim();
  if (number.length > 40) throw new ActionError("invErrNumberTooLong");
  return {
    p_count: requireId(input.countId),
    p_item_id: requireId(input.itemId),
    p_kind: oneOf<ItemKind>(input.kind, ITEM_KINDS),
    p_name: name,
    p_number: number || null,
    p_qty: quantity(input.qty),
    p_unit: oneOf<ItemUnit>(input.unit, ITEM_UNITS),
    p_place: requireId(input.placeId),
  };
}

async function callAddItem(supabase: Db, params: ReturnType<typeof addInput>): Promise<AddItemDuringCountResult> {
  const { data, error } = await supabase.rpc("inventory_add_item_during_count", params);
  if (error) throw inventoryDbError(error);
  const r = (data ?? {}) as {
    item_id?: string;
    line_id?: string;
    duplicate?: boolean;
    other_location?: { item_id: string; location_label: string | null; can_move: boolean };
  };
  // Ключи ответа — прежние (224), смысл с 242: «вещь в месте вне пересчёта», а
  // `location_label` — подпись МЕСТА (или null, если человек его не видит).
  if (r.other_location) {
    return {
      elsewhere: {
        itemId: String(r.other_location.item_id),
        placeLabel: r.other_location.location_label ?? null,
        canMove: Boolean(r.other_location.can_move),
      },
    };
  }
  return { itemId: String(r.item_id), lineId: String(r.line_id), duplicate: Boolean(r.duplicate) };
}

/**
 * «Нет в списке — добавить». Номер ищется по всей фирме: вещь лежит в месте вне
 * пересчёта — `elsewhere` (кнопка «Перенести сюда» при `canMove`, иначе пометка
 * «числится в месте X»; `placeLabel` null, если человек это место не видит). Иначе
 * заводится вещь и строка обхода.
 */
export async function addItemDuringCount(input: AddItemDuringCountInput): Promise<AddItemDuringCountResult> {
  const session = await requireInventoryEdit();
  const params = addInput(input);
  const supabase = await createClient();
  await ownCount(supabase, params.p_count, session);
  // Без revalidatePath — как у recordEntry: экран счёта обновляется сам.
  return callAddItem(supabase, params);
}

/**
 * «Перенести сюда»: вещь из места вне пересчёта переезжает на выбранное место
 * пересчёта (обычное перемещение, журнал помнит «откуда/куда») и встаёт строкой обхода
 * (итог «найдено») — одной транзакцией базы (`inventory_move_item_here`, 242). Нужна
 * правка обоих мест. Повтор после сбоя связи (вещь уже здесь) добавляет строку или
 * возвращает `duplicate`.
 */
export async function moveItemHereDuringCount(
  input: AddItemDuringCountInput & { existingItemId: string; note?: string | null },
): Promise<AddItemDuringCountResult> {
  const session = await requireInventoryEdit();
  requireDirectMember(session);
  const params = addInput(input);
  const existingItemId = requireId(input.existingItemId);
  const supabase = await createClient();
  const count = await ownCount(supabase, params.p_count, session);
  if (!OPEN.includes(count.status)) throw new ActionError("invErrCountNotOpen");
  // Переносим ровно ту вещь, чей номер искали: иначе можно было бы увезти
  // постороннюю вещь и следом завести дубль под введённым номером. Вещь — той же
  // фирмы, что и пересчёт: чужую по id не читаем, даже если база её отдала бы.
  const { data: existing } = await supabase
    .from("inventory_items")
    .select("id, inventory_number")
    .eq("id", existingItemId)
    .eq("organization_id", count.organization_id)
    .maybeSingle();
  if (!existing) throw new ActionError("errRecordGone");
  const number = String(existing.inventory_number);
  if (!params.p_number || params.p_number.toLowerCase() !== number.toLowerCase()) {
    throw new ActionError("errValueUnsupported");
  }
  const { data, error } = await supabase.rpc("inventory_move_item_here", {
    p_count: params.p_count,
    p_item: existingItemId,
    p_place: params.p_place,
    p_qty: params.p_qty,
    p_note: optionalText(input.note, 1000),
  });
  if (error) throw inventoryDbError(error);
  const r = (data ?? {}) as { item_id?: string; line_id?: string; duplicate?: boolean };
  // Вещь сменила место — реестр должен это показать.
  revalidateInventory();
  return { itemId: String(r.item_id ?? existingItemId), lineId: String(r.line_id), duplicate: Boolean(r.duplicate) };
}

/** «Добавлено по ошибке»: строка обхода зачёркивается с причиной; вещь, заведённая этим пересчётом, удаляется. */
export async function withdrawAddedLine(lineId: string, reason: string): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(lineId);
  const text = requiredReason(reason);
  const supabase = await createClient();
  const line = await ownLine(supabase, id, session);
  const before = await itemFiles(supabase, line.item_id, session);
  const { error } = await supabase.rpc("inventory_withdraw_added_line", { p_line: id, p_reason: text });
  if (error) throw inventoryDbError(error);
  await removeFilesIfItemGone(session, before);
  revalidateInventory();
}

/** «Это та же вещь»: строка обхода привязывается к строке снимка; дубль-вещь база удаляет сразу. */
export async function linkSameItem(addedLineId: string, snapshotLineId: string): Promise<void> {
  const session = await requireInventoryEdit();
  const addedId = requireId(addedLineId);
  const snapId = requireId(snapshotLineId);
  const supabase = await createClient();
  const added = await ownLine(supabase, addedId, session);
  const snap = await ownLine(supabase, snapId, session);
  if (added.count_id !== snap.count_id) throw new ActionError("errRecordGone");
  const before = await itemFiles(supabase, added.item_id, session);
  const { error } = await supabase.rpc("inventory_link_same_item", {
    p_added_line: addedId,
    p_snapshot_line: snapId,
  });
  if (error) throw inventoryDbError(error);
  const gone = await removeFilesIfItemGone(session, before);
  // Наклейка на удалённом дубле больше не откроется. У оставшейся вещи отметку
  // «наклеено» сбрасываем: она уходит в «к печати» (решение 2а, спек § 10, § 15 п. 2).
  // Сбой — только в лог: связывание уже состоялось, ронять действие незачем.
  if (gone && before?.label_applied_at && snap.item_id) {
    const { data: reset, error: resetError } = await supabase
      .from("inventory_items")
      .update({ label_applied_at: null })
      .eq("id", snap.item_id)
      .eq("organization_id", inventoryOrgId(session))
      .select("id");
    if (resetError || !reset?.length) {
      console.error("[inventory] label mark not reset:", snap.item_id, resetError?.message ?? "no rows");
    }
  }
  revalidateInventory();
}

/**
 * «Отметить остальное как не найденное» (только в проверке): строки без
 * отметок получают 0 с одной причиной. `placeId` null — по всему пересчёту.
 * Возвращает число отмеченных строк.
 */
export async function markRestMissing(countId: string, placeId: string | null, reason: DifferenceReason): Promise<number> {
  const session = await requireInventoryEdit();
  const id = requireId(countId);
  const place = placeId == null ? null : requireId(placeId);
  if (typeof reason !== "string" || !(DIFFERENCE_REASONS as readonly string[]).includes(reason)) {
    throw new ActionError("invErrReasonMissing");
  }
  const supabase = await createClient();
  await ownCount(supabase, id, session);
  const { data, error } = await supabase.rpc("inventory_mark_rest_missing", {
    p_count: id,
    p_place: place,
    p_reason: reason,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
  return Number(data ?? 0);
}

/** Счёт ↔ проверка. Возврат в `counting` — «Пересчитать заново» (Nachzählung). */
export async function setCountStatus(countId: string, status: "counting" | "review"): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(countId);
  const next = oneOf(status, ["counting", "review"] as const);
  const supabase = await createClient();
  await ownCount(supabase, id, session);
  const { error } = await supabase.rpc("inventory_set_count_status", { p_count: id, p_status: next });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

/** Решение руководителя по строке: причина разницы (null — снять), заметка, перенести ли вещь в реестре. */
export async function setLineResolution(
  lineId: string,
  reason: DifferenceReason | null,
  note: string | null,
  applyMove: boolean,
): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(lineId);
  const why = reason == null ? null : oneOf<DifferenceReason>(reason, DIFFERENCE_REASONS);
  if (typeof applyMove !== "boolean") throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  await ownLine(supabase, id, session);
  const { error } = await supabase.rpc("inventory_set_line_resolution", {
    p_line: id,
    p_reason: why,
    p_note: optionalText(note, 500),
    p_apply_move: applyMove,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

// ── Подписи ─────────────────────────────────────────────────────────────────

/**
 * Подпись под протоколом через SignaturePad (PNG data URL). `signerUserId` — за
 * чьи отметки (считающий) или руководитель; поставить можно на чужом телефоне
 * (`captured_by` — тот, кто вошёл, ставит база). Прежняя живая подпись той же
 * роли и того же человека отменяется сама (`superseded`).
 */
export async function signCount(
  countId: string,
  role: SignatureRole,
  signerUserId: string,
  signerName: string,
  dataUrl: string,
): Promise<{ id: string }> {
  const session = await requireInventoryEdit();
  const id = requireId(countId);
  const who = oneOf<SignatureRole>(role, ["counter", "leader"]);
  const signer = requireId(signerUserId);
  const name = optionalText(signerName, 120);
  if (typeof dataUrl !== "string" || !dataUrl) throw new ActionError("errSignatureInvalid");
  // Сеанс поддержки: политика бакета и функция 224 откажут всё равно — говорим
  // причину сразу, а не «загрузка не удалась».
  requireDirectMember(session);
  const supabase = await createClient();
  const count = await ownCount(supabase, id, session);
  if (!OPEN.includes(count.status)) throw new ActionError("invErrCountNotOpen");
  // Папка — организации пересчёта: у пересчёта фирмы это голова (242), у старого — его локация.
  const orgId = count.organization_id;

  // Без uuid подписанта: путь входит в печать, а uuid в неё не входят (спек 5.1).
  const path = `${inventurSignatureFolder(orgId, id)}${who}-${Date.now()}-${randomUUID().slice(0, 8)}.png`;
  const uploaded = await uploadSignature(supabase, path, dataUrl, "[inventory] signature");
  if ("error" in uploaded) throw new ActionError(uploaded.error === "error" ? "errUploadFailed" : uploaded.error);

  const { data, error } = await supabase.rpc("inventory_add_signature", {
    p_count: id,
    p_role: who,
    p_signer_user: signer,
    p_signer_name: name,
    p_path: path,
  });
  if (error) {
    await removeUnreferencedCountSignature(orgId, id, path);
    throw inventoryDbError(error);
  }
  revalidateInventory();
  return { id: String(data) };
}

/**
 * «Unterschrift nicht möglich» — руководитель отмечает считающего, который не
 * может подписать. Аккаунт удалён — `signerUserId` null и имя из его отметок.
 */
export async function markSignatureUnable(
  countId: string,
  signerUserId: string | null,
  signerName: string,
  reason: string,
): Promise<{ id: string }> {
  const session = await requireInventoryEdit();
  const id = requireId(countId);
  const signer = signerUserId == null ? null : requireId(signerUserId);
  const name = optionalText(signerName, 120);
  if (!signer && !name) throw new ActionError("errValueUnsupported");
  const text = requiredReason(reason);
  const supabase = await createClient();
  await ownCount(supabase, id, session);
  const { data, error } = await supabase.rpc("inventory_mark_signature_unable", {
    p_count: id,
    p_signer_user: signer,
    p_signer_name: name,
    p_reason: text,
  });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
  return { id: String(data) };
}

/** Отменить подпись (не тот человек, ошибка) — с причиной, пока пересчёт открыт. */
export async function voidSignature(sigId: string, reason: string): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(sigId);
  const text = requiredReason(reason);
  const supabase = await createClient();
  const { data: own } = await supabase
    .from("inventory_count_signatures")
    .select("id")
    .eq("id", id)
    .in("organization_id", countOrgIds(session))
    .maybeSingle();
  if (!own) throw new ActionError("errRecordGone");
  const { error } = await supabase.rpc("inventory_void_signature", { p_sig: id, p_reason: text });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}

// ── Закрытие, печать, аннулирование ─────────────────────────────────────────

export interface CloseSummary {
  /** Пересчёт уже был закрыт (повтор кнопки) — итог тот же. */
  alreadyClosed: boolean;
  lines: number;
  results: Record<LineResult, number>;
}

function closeSummary(raw: unknown): CloseSummary {
  const r = (raw ?? {}) as { already_closed?: boolean; lines?: number; results?: Record<string, number> };
  const results = {} as CloseSummary["results"];
  for (const k of ["ok", "missing", "still_missing", "surplus", "moved", "found", "recorded"] as const) {
    results[k] = Number(r.results?.[k] ?? 0);
  }
  return { alreadyClosed: Boolean(r.already_closed), lines: Number(r.lines ?? 0), results };
}

/** Есть ли уже печать; `null` — журнал не прочитался (тогда второй печати не ставим). */
async function hasSeal(orgId: string, countId: string): Promise<boolean | null> {
  try {
    return Boolean(await sealedInventoryHash(orgId, countId));
  } catch (e) {
    console.error("[inventory seal] журнал не прочитан", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Закрыть пересчёт: функция 224 проверяет полноту, причины и свежесть подписей
 * (те же коды, что `canClose`), пишет итог в строки и в реестр. Затем сервер
 * ставит печать. `sealed: false` — печать не записалась: экран предлагает
 * «Поставить печать» (`sealCountAgain`). Повтор на закрытом не ставит вторую.
 */
export async function closeCount(countId: string): Promise<{ sealed: boolean; summary: CloseSummary }> {
  const session = await requireInventoryEdit();
  requireDirectMember(session);
  const id = requireId(countId);
  const supabase = await createClient();
  const { organization_id: orgId } = await ownCount(supabase, id, session);
  const { data, error } = await supabase.rpc("inventory_close_count", { p_count: id });
  if (error) throw inventoryDbError(error);
  const existing = await hasSeal(orgId, id);
  const sealed = existing === null ? false : existing || Boolean(await recordInventorySeal(orgId, id, session.userId));
  revalidateInventory();
  return { sealed, summary: closeSummary(data) };
}

/**
 * «Поставить печать» — только закрытому, только если печати ещё нет и только
 * руководителю пересчёта. Печать пишется служебным ключом, функции базы за ней нет —
 * поэтому роль проверяем здесь (`inventory_count_leader`, 242): считающий или любой
 * другой с правкой печать не ставит.
 */
export async function sealCountAgain(countId: string): Promise<{ sealed: boolean }> {
  const session = await requireInventoryEdit();
  requireDirectMember(session);
  const id = requireId(countId);
  const supabase = await createClient();
  const count = await ownCount(supabase, id, session);
  const { data: lead, error: leadError } = await supabase.rpc("inventory_count_leader", { p_count: id });
  if (leadError) throw inventoryDbError(leadError);
  if (lead !== true) throw new ActionError("errNoRightsHere");
  if (count.status !== "closed") throw new ActionError("invErrCountNotClosed");
  // Печать — по организации пересчёта: старый (до 240) печатается на своей локации.
  const orgId = count.organization_id;
  const existing = await hasSeal(orgId, id);
  if (existing === null) throw new ActionError("error");
  if (existing) return { sealed: true };
  const sealed = Boolean(await recordInventorySeal(orgId, id, session.userId));
  revalidateInventory();
  return { sealed };
}

/** Аннулировать открытый пересчёт с причиной; Inventursperre снимается. Закрытый не аннулируется. */
export async function annulCount(countId: string, reason: string): Promise<void> {
  const session = await requireInventoryEdit();
  const id = requireId(countId);
  const text = requiredReason(reason);
  const supabase = await createClient();
  await ownCount(supabase, id, session);
  const { error } = await supabase.rpc("inventory_annul_count", { p_count: id, p_reason: text });
  if (error) throw inventoryDbError(error);
  revalidateInventory();
}
