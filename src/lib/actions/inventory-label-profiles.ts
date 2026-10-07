"use server";

// Профили принтеров фирмы для наклеек на ленту P-touch (спек 2026-10-07-ptouch-labels, § 5).
//
// Гард — `requireInventoryEdit` (вход + право + платёжный барьер); второй слой — RLS 235
// (запись — правка «Инвентаря», столбцовые права на INSERT/UPDATE). Профиль принадлежит
// ГОЛОВНОЙ организации фирмы, а не локации: принтер один на склады всей фирмы.
// Ввод проверяется чистой `labelProfileInputError` и пишется обрезанным; update/delete
// с `.select("id")`: отказ RLS — ноль строк без ошибки, его нельзя принять за успех.
// Ноль строк после гарда — профиля больше нет (`invLblProfileGone`): клиент обновляет список.
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { cleanLabelProfileName, labelProfileInputError, type LabelProfileInput } from "@/lib/inventory/label-profiles";
import { labelProfileOrgId } from "@/lib/inventory/label-profiles-server";
import { inventoryDbError, requireInventoryEdit } from "@/lib/inventory/require-server";
import { createClient } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function revalidateLabels() {
  revalidatePath("/inventory/labels");
  revalidatePath("/inventory", "layout");
}

function requireId(id: unknown): string {
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new ActionError("errRecordGone");
  return id;
}

/** Проверенные значения колонок; ошибка ввода — ActionError с ключом словаря. */
function checked(input: LabelProfileInput) {
  const problem = labelProfileInputError(input);
  if (problem) throw new ActionError(problem);
  return {
    name: cleanLabelProfileName(input.name),
    model: input.model,
    tape_mm: Number(input.tapeMm),
  };
}

type DbErr = { message: string; code?: string; details?: string | null };

/** 23505 — занято название (уникальный индекс по фирме и имени без регистра). */
function writeError(error: DbErr): ActionError {
  if (error.code === "23505") return new ActionError("invLblErrNameTaken");
  return inventoryDbError(error);
}

export async function createLabelProfile(input: LabelProfileInput): Promise<{ id: string }> {
  const session = await requireInventoryEdit();
  const v = checked(input);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_label_profiles")
    .insert({ organization_id: labelProfileOrgId(session), ...v })
    .select("id")
    .single();
  if (error || !data) throw writeError(error ?? { message: "no row" });
  revalidateLabels();
  return { id: data.id as string };
}

export async function updateLabelProfile(id: string, input: LabelProfileInput): Promise<void> {
  const session = await requireInventoryEdit();
  const profileId = requireId(id);
  const v = checked(input);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_label_profiles")
    .update(v)
    .eq("id", profileId)
    .eq("organization_id", labelProfileOrgId(session))
    .select("id");
  if (error) throw writeError(error);
  // Гард пройден, а строки нет: профиль уже удалил кто-то другой (или он другой фирмы).
  if (!data?.length) throw new ActionError("invLblProfileGone");
  revalidateLabels();
}

export async function deleteLabelProfile(id: string): Promise<void> {
  const session = await requireInventoryEdit();
  const profileId = requireId(id);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_label_profiles")
    .delete()
    .eq("id", profileId)
    .eq("organization_id", labelProfileOrgId(session))
    .select("id");
  if (error) throw inventoryDbError(error);
  // Гард пройден, а строки нет: профиль уже удалил кто-то другой (или он другой фирмы).
  if (!data?.length) throw new ActionError("invLblProfileGone");
  revalidateLabels();
}
