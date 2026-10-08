// src/lib/actions/workshop.ts — склад запчастей и оборудование мастерской.
// Гард: модуль 'maintenance' (мастерская = домен обслуживания, отдельного
// ключа прав по решению из спеки не заводим). Журналы движений и проверок —
// append-only: экшенов update/delete для них нет намеренно.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { explainDbError } from "./explain-error";
import type {
  CompatibleModel,
  WorkshopCheckResult,
  WorkshopItemCategory,
  WorkshopItemUnit,
  WorkshopMovementKind,
} from "@/types/database";

async function requireMaintenanceAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "maintenance")) throw refuseEdit(session);
  return session;
}

/** Сырой текст Postgres наружу не отдаём: ключ словаря с объяснением, текст — в лог. */
function dbError(error: { message: string; code?: string }): string {
  console.error("[workshop]", error.message);
  return explainDbError(error);
}

function cleanModels(models: CompatibleModel[]): CompatibleModel[] {
  return models
    .map((m) => ({ make: m.make.trim(), model: m.model.trim() }))
    .filter((m) => m.make && m.model);
}

// ── Склад: позиции ──────────────────────────────────────────────────────────

export type StockItemInput = {
  name: string;
  category: WorkshopItemCategory;
  unit: WorkshopItemUnit;
  partNumber?: string;
  minQuantity: number;
  compatibleModels: CompatibleModel[];
  note?: string;
};

export async function addStockItem(
  input: StockItemInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const session = await requireMaintenanceAccess();
  const name = input.name.trim();
  if (!name) return { ok: false, error: "errFieldMissing" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workshop_items")
    .insert({
      organization_id: session.organization!.id,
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
  const session = await requireMaintenanceAccess();
  const name = input.name.trim();
  if (!name) return { ok: false, error: "errFieldMissing" };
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
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/** Архив вместо удаления — журнал движений сохраняется (append-only история). */
export async function archiveStockItem(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) return { ok: false, error: dbError(error) };
  // Ноль строк без ошибки — отказ политики, а не «сохранено» (L, 27.09).
  if (!changed?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

export async function restoreStockItem(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_items")
    .update({ archived_at: null })
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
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
  vehicleId?: string | null;
  occurredOn: string;
  note?: string;
};

export async function addMovement(
  input: MovementInput,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireMaintenanceAccess();
  if (!(input.quantity > 0)) return { ok: false, error: "errAmountInvalid" };
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "workshop_items", input.itemId, orgId, "notFound");
  await assertOwned(supabase, "vehicles", input.vehicleId, orgId, "vehicle_not_found");
  const { error } = await supabase.from("workshop_movements").insert({
    organization_id: orgId,
    item_id: input.itemId,
    kind: input.kind,
    quantity: input.quantity,
    // Цена закупки — атрибут прихода; для расхода игнорируем молча.
    unit_price: input.kind === "in" ? (input.unitPrice ?? null) : null,
    vehicle_id: input.kind === "out" ? (input.vehicleId ?? null) : null,
    occurred_on: input.occurredOn,
    note: input.note?.trim() ?? "",
    recorded_by: session.userId,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

// ── Оборудование ────────────────────────────────────────────────────────────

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
    name: input.name.trim(),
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
  const session = await requireMaintenanceAccess();
  if (!input.name.trim()) return { ok: false, error: "errFieldMissing" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workshop_equipment")
    .insert({ organization_id: session.organization!.id, ...equipmentRow(input) })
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
  const session = await requireMaintenanceAccess();
  if (!input.name.trim()) return { ok: false, error: "errFieldMissing" };
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_equipment")
    .update(equipmentRow(input))
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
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
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { data: changed, error } = await supabase
    .from("workshop_equipment")
    .update({ status })
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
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
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "workshop_equipment", input.equipmentId, orgId, "notFound");
  const { error } = await supabase.from("workshop_equipment_checks").insert({
    organization_id: orgId,
    equipment_id: input.equipmentId,
    checked_on: input.checkedOn,
    result: input.result,
    note: input.note?.trim() ?? "",
    recorded_by: session.userId,
  });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath("/workshop", "layout");
  return { ok: true };
}
