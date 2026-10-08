// src/lib/actions/complaints.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { recordAuditEvent } from "@/lib/audit/log";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { complaintPhotoPrefix, ownComplaintPhotoPaths } from "@/lib/complaints/photo-paths";
import { assertOwned } from "./ownership";
import type {
  ComplaintType,
  ComplaintGlsStatus,
  ComplaintInternalStatus,
} from "@/types/database";

async function requireClaimsAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "claims")) {
    throw refuseEdit(session);
  }
  return session;
}

export type ComplaintInput = {
  parcelNumber?: string;
  driverId?: string | null;
  occurredOn: string;
  type: ComplaintType;
  description: string;
  glsStatus: ComplaintGlsStatus;
  internalStatus: ComplaintInternalStatus;
  value: number;
  comment?: string;
  /** Тур: id существующего (из селекта формы)… */
  tourId?: string | null;
  /** …или номер с бумаги (Vision/пакет): тур находится или создаётся. */
  tourNumber?: string | null;
  /** Ключи фото бумаг в бакете documents (жалоба из фото; бумаг может быть 2). */
  sourcePhotoPaths?: string[];
};

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Id водителя и тура приходят из браузера. RLS проверяет только
 * `organization_id` самой жалобы, а не то, что водитель или тур — этой фирмы:
 * без проверки жалобу можно привязать к чужому человеку. `assertOwned` кидает
 * обычный Error, чей текст прод-сборка стирает, — здесь он становится
 * ActionError с кодом, который форма переводит.
 */
async function assertOwnedRef(
  supabase: Db,
  table: "employees" | "tours",
  id: string | null | undefined,
  orgId: string,
  code: string,
): Promise<void> {
  try {
    await assertOwned(supabase, table, id, orgId, code);
  } catch {
    throw new ActionError(code);
  }
}

// tourId приоритетнее; tourNumber (с бумаги) — find-or-create: пользователь
// видел номер в карточке/форме до сохранения, тихого мусора от OCR нет.
async function resolveComplaintTourId(
  supabase: Db,
  orgId: string,
  input: Pick<ComplaintInput, "tourId" | "tourNumber">,
): Promise<string | null | undefined> {
  if (input.tourId !== undefined) {
    await assertOwnedRef(supabase, "tours", input.tourId, orgId, "tour_not_found");
    return input.tourId || null;
  }
  if (input.tourNumber !== undefined) {
    if (!input.tourNumber?.trim()) return null;
    const tour = await findOrCreateTour(supabase, orgId, input.tourNumber);
    return tour?.id ?? null;
  }
  return undefined; // поле не трогали
}

export async function addComplaint(input: ComplaintInput) {
  const session = await requireClaimsAccess();
  const orgId = session.organization!.id;
  // Ключи фото тоже из браузера: чужой путь в жалобе означал бы, что удаление
  // жалобы служебным ключом сотрёт файл другой фирмы. Принимаем только свою папку.
  const paths = input.sourcePhotoPaths ?? [];
  if (ownComplaintPhotoPaths(paths, orgId).length !== paths.length) {
    throw new ActionError("invalid_photo_path");
  }
  const supabase = await createClient();
  await assertOwnedRef(supabase, "employees", input.driverId, orgId, "driver_not_found");
  const tourId = await resolveComplaintTourId(supabase, orgId, input);
  const { data, error } = await supabase
    .from("complaints")
    .insert({
      organization_id: orgId,
      parcel_number: input.parcelNumber ?? "",
      driver_id: input.driverId || null,
      occurred_on: input.occurredOn,
      type: input.type,
      description: input.description,
      gls_status: input.glsStatus,
      internal_status: input.internalStatus,
      tour_id: tourId ?? null,
      value: input.value,
      comment: input.comment ?? "",
      source_photo_paths: paths,
      recorded_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
  return data.id as string;
}

export async function updateComplaint(input: { id: string } & Omit<Partial<ComplaintInput>, "sourcePhotoPaths">) {
  const session = await requireClaimsAccess();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.driverId !== undefined) {
    await assertOwnedRef(supabase, "employees", input.driverId, orgId, "driver_not_found");
  }
  const tourId = await resolveComplaintTourId(supabase, orgId, input);
  if (tourId !== undefined) patch.tour_id = tourId;
  if (input.parcelNumber !== undefined) patch.parcel_number = input.parcelNumber;
  if (input.driverId !== undefined) patch.driver_id = input.driverId || null;
  if (input.occurredOn !== undefined) patch.occurred_on = input.occurredOn;
  if (input.type !== undefined) patch.type = input.type;
  if (input.description !== undefined) patch.description = input.description;
  if (input.glsStatus !== undefined) patch.gls_status = input.glsStatus;
  if (input.internalStatus !== undefined) patch.internal_status = input.internalStatus;
  if (input.value !== undefined) patch.value = input.value;
  if (input.comment !== undefined) patch.comment = input.comment;
  // `.select("id")`: отказ RLS или удалённая в соседней вкладке жалоба — ноль
  // строк без ошибки. Без проверки форма сообщала бы «сохранено» впустую.
  const { data, error } = await supabase
    .from("complaints")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("complaint_not_found");
  revalidatePath("/complaints", "layout");
}

/**
 * Удаление жалобы — насовсем (архива у жалоб нет). Поэтому:
 * 1. строка удаляется с `.select("id")` — отказ политики не выглядит успехом;
 * 2. в журнал `audit_log` ложится, что именно удалили (без имён людей:
 *    журнал читает любой член фирмы);
 * 3. фото бумаг убираются из хранилища служебным ключом — удалять в бакете
 *    может только админ фирмы (008), а без этого файлы остались бы сиротами.
 *    Служебный ключ — только после гарда и только после удалённой строки, и
 *    только по путям в папке своей фирмы.
 */
export async function deleteComplaint(id: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: before, error: readError } = await supabase
    .from("complaints")
    .select("id, parcel_number, occurred_on, type, value, gls_status, internal_status, source_photo_paths")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!before) throw new ActionError("complaint_not_found");

  const { data, error } = await supabase
    .from("complaints")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("delete_denied");

  const photoPaths = ownComplaintPhotoPaths(before.source_photo_paths ?? [], orgId);
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "complaint",
    entityId: id,
    action: "complaint_deleted",
    payload: {
      parcel_number: before.parcel_number,
      occurred_on: before.occurred_on,
      type: before.type,
      value: before.value,
      gls_status: before.gls_status,
      internal_status: before.internal_status,
      photos: photoPaths.length,
    },
  });

  revalidatePath("/complaints", "layout");
  if (photoPaths.length) {
    const { error: rmError } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .remove(photoPaths);
    // Строка уже удалена и записана в журнал — повторить нечего. Файлы-сироты
    // не видны никому, кроме админа бакета; пишем в лог, а не пугаем человека.
    if (rmError) {
      console.error(`[complaints] photo cleanup failed under ${complaintPhotoPrefix(orgId)}:`, rmError.message);
    }
  }
}
