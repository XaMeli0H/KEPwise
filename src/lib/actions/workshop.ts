// src/lib/actions/workshop.ts — склад запчастей и оборудование мастерской.
// Гард: модуль 'maintenance' (мастерская = домен обслуживания, отдельного
// ключа прав по решению из спеки не заводим). Склад и оборудование общие на
// фирму (246): строки лежат на головной организации (company_id), «Все локации»
// правку не закрывает. Журналы движений и проверок — append-only: экшенов
// update/delete для них нет намеренно. Расход со склада в ремонт идёт функцией
// базы `repair_add_stock_part` (repairs.ts); здесь расход — только свободный.
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireWorkshopEdit, workshopCompanyId } from "@/lib/workshop/require-server";
import { planKey } from "@/lib/workshop/service-plan";
import { isIsoDate, isUuid } from "@/lib/fuel-audit/validate";
import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "./action-error";
import { readAll } from "@/lib/supabase/paged";
import { stockBalance } from "@/lib/workshop/logic";
import { explainDbError } from "./explain-error";
import { WORKSHOP_ITEM_CATEGORIES } from "@/types/database";
import type {
  CompatibleModel,
  WorkshopCheckResult,
  WorkshopItemCategory,
  WorkshopItemUnit,
  WorkshopMovementKind,
} from "@/types/database";


/** Сырой текст Postgres наружу не отдаём: ключ словаря с объяснением, текст — в лог. */
function dbError(error: { message: string; code?: string }): string {
  console.error("[workshop]", error.message);
  return explainDbError(error);
}

/** Битый id не уходит в базу: она ответила бы 22P02, а человеку нужно «записи нет». */
function rowId(value: unknown): string {
  if (!isUuid(value)) throw new ActionError("not_found");
  return value;
}

/** Дата движения или проверки: существующий день, не позже сегодняшнего (по часовому поясу фирмы). */
function pastDate(value: unknown, timezone: string): string {
  if (!isIsoDate(value)) throw new ActionError("errDateInvalid");
  if (value > todayIn(timezone)) throw new ActionError("date_in_future");
  return value;
}

/** Название из формы: строка без краёв; нет поля или не строка — пусто (отказ «поле не заполнено», а не TypeError). */
function nameOf(input: { name?: unknown } | null | undefined): string {
  return typeof input?.name === "string" ? input.name.trim() : "";
}

/** Категория из тех, что предлагает форма (263): снятую «Расходники» и чужое значение не пишем. */
function categoryOk(input: { category?: unknown }): boolean {
  return (WORKSHOP_ITEM_CATEGORIES as readonly unknown[]).includes(input.category);
}

/** Потолки ввода — как у запчастей ремонта (`repairs.ts`): выше — опечатка, а не количество. */
const MAX_QUANTITY = 100_000;
const MAX_PRICE = 1_000_000;

/** Количество движения: число больше нуля, до сотых (`numeric(10,2)`); иначе null. */
function movementQuantity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_QUANTITY) return null;
  const q = Math.round(value * 100) / 100;
  return q > 0 ? q : null;
}

/** Цена прихода: пусто — «не указана» (null); иначе неотрицательное число до центов. `false` — отказ. */
function movementPrice(value: unknown): number | null | false {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_PRICE) return false;
  return Math.round(value * 100) / 100;
}

/** Модель в форме позиции: марка, модель и необязательные годы выпуска. */
export type CompatibleModelInput = {
  make: string;
  model: string;
  year_from?: number | null;
  year_to?: number | null;
};

function year(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1950 && value <= 2100 ? value : undefined;
}

/** Ключи марки и модели — по `planKey`, как в регламенте: «Sprinter 316» и «sprinter» сходятся. */
function cleanModels(models: CompatibleModelInput[]): CompatibleModel[] {
  return models
    .map((m) => {
      const make = m.make.trim();
      const model = m.model.trim();
      let from = year(m.year_from);
      let to = year(m.year_to);
      if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from];
      return {
        make,
        model,
        make_key: planKey(make),
        model_key: planKey(model),
        ...(from !== undefined ? { year_from: from } : {}),
        ...(to !== undefined ? { year_to: to } : {}),
      };
    })
    .filter((m) => m.make_key && m.model_key);
}

/** Позиция или оборудование — этой фирмы? Чужой id не уходит в журнал. */
async function assertCompany(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "workshop_items" | "workshop_equipment",
  rowId: string,
  companyId: string,
): Promise<void> {
  const { data, error } = await supabase.from(table).select("id").eq("id", rowId).eq("company_id", companyId).maybeSingle();
  // Сбой чтения — не «позиции нет»: объясняем причину, а не прячем её за notFound.
  if (error) throw new ActionError(dbError(error));
  if (!data) throw new ActionError("notFound");
}

/** Позиция этой фирмы: единица и архив; чужой id — «записи нет». Единицы в ответе нет — не проверяем целое. */
async function itemInfo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  itemId: string,
  companyId: string,
): Promise<{ unit: WorkshopItemUnit | undefined; archived: boolean }> {
  const { data, error } = await supabase
    .from("workshop_items")
    .select("id, unit, archived_at")
    .eq("id", itemId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new ActionError(dbError(error));
  if (!data) throw new ActionError("notFound");
  const row = data as { unit?: WorkshopItemUnit; archived_at?: string | null };
  return { unit: row.unit, archived: Boolean(row.archived_at) };
}

// ── Склад: позиции ──────────────────────────────────────────────────────────

export type StockItemInput = {
  name: string;
  category: WorkshopItemCategory;
  unit: WorkshopItemUnit;
  partNumber?: string;
  minQuantity: number;
  compatibleModels: CompatibleModelInput[];
  note?: string;
};

export async function addStockItem(
  input: StockItemInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const session = await requireWorkshopEdit();
  const name = nameOf(input);
  if (!name) return { ok: false, error: "errFieldMissing" };
  if (!categoryOk(input)) return { ok: false, error: "errValueUnsupported" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workshop_items")
    .insert({
      company_id: workshopCompanyId(session),
      name,
      category: input.category,
      unit: input.unit,
      part_number: input.partNumber?.trim() ?? "",
      min_quantity: Math.max(0, input.minQuantity),
      compatible_models: cleanModels(input.compatibleModels),
      note: input.note?.trim() ?? "",
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true, id: data.id as string };
}

export async function updateStockItem(
  id: string,
  input: StockItemInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  const name = nameOf(input);
  if (!name) return { ok: false, error: "errFieldMissing" };
  if (!categoryOk(input)) return { ok: false, error: "errValueUnsupported" };
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({
      name,
      category: input.category,
      unit: input.unit,
      part_number: input.partNumber?.trim() ?? "",
      min_quantity: Math.max(0, input.minQuantity),
      compatible_models: cleanModels(input.compatibleModels),
      note: input.note?.trim() ?? "",
    })
    .eq("id", id)
    .eq("company_id", workshopCompanyId(session))
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/** Архив вместо удаления — журнал движений сохраняется (append-only история). */
export async function archiveStockItem(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", workshopCompanyId(session))
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/**
 * «Удалить» позицию (29.10, решение владельца): только когда на складе 0. Удаление — это
 * архив: журнал движений и партии остаются (append-only история), вернуть позицию можно
 * из «Архив» внизу склада. Остаток считаем здесь по журналу, а не верим кнопке: между
 * открытием шторки и нажатием могли записать приход.
 */
export async function deleteStockItem(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  const companyId = workshopCompanyId(session);
  const supabase = await createClient();
  // Журнал — растущая таблица: PostgREST молча отдаёт не больше 1000 строк.
  const { data: moves, error: readError } = await readAll<{ kind: WorkshopMovementKind; quantity: number }>(
    (from, to) =>
      supabase
        .from("workshop_movements")
        .select("kind, quantity")
        .eq("item_id", id)
        .eq("company_id", companyId)
        .order("id")
        .range(from, to),
  );
  if (readError) return { ok: false, error: dbError(readError) };
  const balance = stockBalance(moves.map((m) => ({ kind: m.kind, quantity: Number(m.quantity) })));
  if (balance !== 0) return { ok: false, error: "wsErrItemNotEmpty" };
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", companyId)
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «удалено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

export async function restoreStockItem(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({ archived_at: null })
    .eq("id", id)
    .eq("company_id", workshopCompanyId(session))
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

// ── Склад: движения (append-only) ───────────────────────────────────────────

export type MovementInput = {
  itemId: string;
  kind: WorkshopMovementKind;
  quantity: number;
  unitPrice?: number | null;
  /** Свободный расход (разлили, потеряли, списали): причина обязательна. В ремонт — `addStockPart`. */
  reason?: string;
  occurredOn: string;
  note?: string;
  /** Поставщик закупки (252): только у прихода, до 120 знаков. */
  supplier?: string;
  /** Приход — не закупка (252): начальный остаток, корректировка после инвентаризации. */
  isAdjustment?: boolean;
};

/** Поставщик — свободный текст: края и лишние пробелы убираем, длину держит и CHECK 252. */
const SUPPLIER_MAX = 120;
/** Причина и заметка движения. */
const TEXT_MAX = 500;
function supplierOf(value: unknown): string | false {
  if (value == null) return "";
  if (typeof value !== "string") return false;
  const s = value.replace(/\s+/g, " ").trim();
  return s.length > SUPPLIER_MAX ? false : s;
}

export async function addMovement(
  input: MovementInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  const itemId = rowId(input.itemId);
  const occurredOn = pastDate(input.occurredOn, session.organization.timezone);
  // Форма проверяет то же, но действие зовут и мимо неё: NaN, бесконечность и минус до базы не идут.
  const quantity = movementQuantity(input.quantity);
  if (quantity === null) return { ok: false, error: "errAmountInvalid" };
  const unitPrice = input.kind === "in" ? movementPrice(input.unitPrice) : null;
  if (unitPrice === false) return { ok: false, error: "errAmountInvalid" };
  // Потолок длины — как у формы: журнал не правится и не удаляется, и строка любого размера
  // навсегда утяжеляла бы экраны склада и закупок.
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, TEXT_MAX) : "";
  // Расход без записи о работе обязан объяснить, куда ушла запчасть (CHECK 246 держит то же).
  if (input.kind === "out" && !reason) return { ok: false, error: "wsErrReasonRequired" };
  // Поставщик — атрибут закупки: у расхода и у прихода «остаток / корректировка» его нет.
  const supplier = input.kind === "in" && input.isAdjustment !== true ? supplierOf(input.supplier) : "";
  if (supplier === false) return { ok: false, error: "wsErrSupplierLong" };
  const supabase = await createClient();
  const companyId = workshopCompanyId(session);
  const { unit, archived } = await itemInfo(supabase, itemId, companyId);
  // В архивную позицию не закупают: карточка форму прячет, действие зовут и мимо неё.
  if (input.kind === "in" && archived) return { ok: false, error: "wsErrItemArchived" };
  // Штуки и комплекты — только целые (как в ремонте); литры — до сотых.
  if (unit !== undefined && unit !== "liter" && !Number.isInteger(quantity)) return { ok: false, error: "repairQtyWhole" };
  const { error } = await supabase.from("workshop_movements").insert({
    company_id: companyId,
    item_id: itemId,
    kind: input.kind,
    quantity,
    // Цена закупки — атрибут прихода; для расхода игнорируем молча.
    unit_price: unitPrice,
    reason: input.kind === "out" ? reason : "",
    occurred_on: occurredOn,
    note: typeof input.note === "string" ? input.note.trim().slice(0, TEXT_MAX) : "",
    recorded_by: session.userId,
    // Оба поля — в каждой строке явно: атрибуты прихода, у расхода пустые (CHECK 252).
    supplier,
    is_adjustment: input.kind === "in" && input.isAdjustment === true,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/**
 * «Это ошибка» у прихода (252): журнал не правится, поэтому ошибочный приход гасится
 * сторно-списанием на то же количество со ссылкой `reverses_id`. Остаток уменьшается сам,
 * а приход выпадает из закупок, сумм и «последней цены». Что цель — приход без ремонта этой
 * фирмы и что её ещё не отменяли, перепроверяет страж базы.
 */
export async function reverseReceipt(input: {
  movementId: string;
  reason: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  const movementId = rowId(input.movementId);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, TEXT_MAX) : "";
  if (!reason) return { ok: false, error: "wsErrReasonRequired" };
  const supabase = await createClient();
  const companyId = workshopCompanyId(session);
  const { data: target, error: readError } = await supabase
    .from("workshop_movements")
    .select("id, item_id, kind, quantity, repair_part_id")
    .eq("id", movementId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (readError) return { ok: false, error: dbError(readError) };
  if (!target) return { ok: false, error: "notFound" };
  if (target.kind !== "in" || target.repair_part_id) return { ok: false, error: "wsErrReversalInvalid" };
  const { error } = await supabase.from("workshop_movements").insert({
    company_id: companyId,
    item_id: target.item_id,
    kind: "out",
    quantity: target.quantity,
    unit_price: null,
    reason,
    // День отмены — сегодня фирмы: сторно случилось сейчас, а не в день ошибочного прихода.
    occurred_on: todayIn(session.organization.timezone),
    note: "",
    recorded_by: session.userId,
    supplier: "",
    is_adjustment: false,
    reverses_id: movementId,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

// ── Оборудование ────────────────────────────────────────────────────────────

/**
 * «Изменить» закупку (279): поставщик и заметка правятся на месте, дата / количество / цена /
 * вид — сторно старой + новая строка (replaces_id); разборы переносятся и ремонты
 * пересчитываются внутри функции базы. Валидация полей — как у `addMovement`.
 */
export async function editPurchase(input: {
  movementId: string;
  occurredOn: string;
  quantity: number;
  unitPrice: number | null;
  supplier?: string;
  isAdjustment: boolean;
  note?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const session = await requireWorkshopEdit();
  const movementId = rowId(input.movementId);
  const occurredOn = pastDate(input.occurredOn, session.organization.timezone);
  const quantity = movementQuantity(input.quantity);
  if (quantity === null) return { ok: false, error: "errAmountInvalid" };
  const unitPrice = movementPrice(input.unitPrice);
  if (unitPrice === false) return { ok: false, error: "errAmountInvalid" };
  const isAdjustment = input.isAdjustment === true;
  const supplier = isAdjustment ? "" : supplierOf(input.supplier);
  if (supplier === false) return { ok: false, error: "wsErrSupplierLong" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("workshop_purchase_edit", {
    p_old: movementId,
    p_payload: {
      occurred_on: occurredOn,
      quantity,
      unit_price: unitPrice,
      supplier,
      note: typeof input.note === "string" ? input.note.trim().slice(0, TEXT_MAX) : "",
      is_adjustment: isAdjustment,
    },
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true, id: String(data) };
}

/**
 * «Восстановить» удалённую закупку (280): новая строка-копия со ссылкой на удалённую; партия
 * разбирается как обычный приход и сама покрывает списания, оставшиеся без закупки.
 */
export async function restorePurchase(movementId: string): Promise<{ ok: boolean; error?: string }> {
  await requireWorkshopEdit();
  const id = rowId(movementId);
  const supabase = await createClient();
  const { error } = await supabase.rpc("workshop_purchase_restore", { p_old: id });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

export type EquipmentInput = {
  name: string;
  description?: string;
  purchasedOn?: string | null;
  purchaseCost?: number | null;
  supplier?: string;
  serialNumber?: string;
  warrantyUntil?: string | null;
  uvvIntervalMonths?: number | null;
};

function equipmentRow(input: EquipmentInput) {
  return {
    name: nameOf(input),
    description: input.description?.trim() ?? "",
    purchased_on: input.purchasedOn || null,
    purchase_cost: input.purchaseCost ?? null,
    supplier: input.supplier?.trim() ?? "",
    serial_number: input.serialNumber?.trim() ?? "",
    warranty_until: input.warrantyUntil || null,
    uvv_interval_months: input.uvvIntervalMonths || null,
  };
}

export async function addEquipment(
  input: EquipmentInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const session = await requireWorkshopEdit();
  if (!nameOf(input)) return { ok: false, error: "errFieldMissing" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workshop_equipment")
    .insert({ company_id: workshopCompanyId(session), ...equipmentRow(input) })
    .select("id")
    .single();
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true, id: data.id as string };
}

export async function updateEquipment(
  id: string,
  input: EquipmentInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  if (!nameOf(input)) return { ok: false, error: "errFieldMissing" };
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_equipment")
    .update(equipmentRow(input))
    .eq("id", id)
    .eq("company_id", workshopCompanyId(session))
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

export async function setEquipmentStatus(
  id: string,
  status: "active" | "retired",
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  rowId(id);
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_equipment")
    .update({ status })
    .eq("id", id)
    .eq("company_id", workshopCompanyId(session))
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

// ── Проверки оборудования (append-only) ─────────────────────────────────────

export type EquipmentCheckInput = {
  equipmentId: string;
  checkedOn: string;
  result: WorkshopCheckResult;
  note?: string;
};

export async function addEquipmentCheck(
  input: EquipmentCheckInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  const equipmentId = rowId(input.equipmentId);
  const checkedOn = pastDate(input.checkedOn, session.organization.timezone);
  const supabase = await createClient();
  const companyId = workshopCompanyId(session);
  await assertCompany(supabase, "workshop_equipment", equipmentId, companyId);
  const { error } = await supabase.from("workshop_equipment_checks").insert({
    company_id: companyId,
    equipment_id: equipmentId,
    checked_on: checkedOn,
    result: input.result,
    note: input.note?.trim() ?? "",
    recorded_by: session.userId,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/** Длина причины отмены проверки — как в CHECK базы (255). */
const VOID_REASON_MAX = 200;

/**
 * «Это ошибка» у проверки UVV (255): журнал не правится — дописывается строка-отмена со
 * ссылкой `voids_id` и причиной. Отменённая проверка остаётся в журнале зачёркнутой, срок
 * следующей считается без неё. Саму отмену не снимают: верную проверку записывают заново.
 * Что цель — проверка этой фирмы и что её ещё не отменяли, перепроверяет страж базы.
 */
export async function voidEquipmentCheck(input: {
  checkId: string;
  reason: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requireWorkshopEdit();
  const checkId = rowId(input.checkId);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, VOID_REASON_MAX) : "";
  if (!reason) return { ok: false, error: "wsErrCheckVoidReason" };
  const supabase = await createClient();
  const companyId = workshopCompanyId(session);
  const { data: target, error: readError } = await supabase
    .from("workshop_equipment_checks")
    .select("id, equipment_id, result, voids_id")
    .eq("id", checkId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (readError) return { ok: false, error: dbError(readError) };
  if (!target) return { ok: false, error: "notFound" };
  if (target.voids_id) return { ok: false, error: "wsErrCheckVoidInvalid" };
  const { error } = await supabase.from("workshop_equipment_checks").insert({
    company_id: companyId,
    equipment_id: target.equipment_id,
    // День отмены — сегодня фирмы: отмена случилась сейчас, а не в день ошибочной проверки.
    checked_on: todayIn(session.organization.timezone),
    result: target.result,
    note: reason,
    recorded_by: session.userId,
    voids_id: checkId,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}
