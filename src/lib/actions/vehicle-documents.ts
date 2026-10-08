// src/lib/actions/vehicle-documents.ts
"use server";

import { revalidatePath } from "next/cache";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { assertUploadedObject, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { assertOwned } from "./ownership";
import type { VehicleDocumentType } from "@/types/database";

async function requireVehicleDocAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "fleet") ||
    canEditModule(session, "maintenance");
  if (!ok) throw refuseEdit(session);
  return session;
}

/**
 * Путь скана — только под своей машиной: `<org>/<vehicle>/<имя>`. Удаление
 * ниже идёт сервисным ключом, поэтому строка не должна уметь ссылаться на
 * чужой объект бакета (документы сотрудников, снапшоты, другая организация).
 */
function assertVehicleFilePath(path: string, orgId: string, vehicleId: string) {
  if (!isOwnedObjectPath(path, vehicleDocFolder(orgId, vehicleId))) throw new ActionError("Forbidden");
}

function vehicleDocFolder(orgId: string, vehicleId: string): string {
  return `${orgId}/${vehicleId}/`;
}

export async function addVehicleDocument(input: {
  vehicle_id: string;
  doc_type: VehicleDocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  /**
   * Скан уже в бакете: браузер кладёт его сам (`direct-upload.ts`) — у server
   * action лимит тела 2 МБ, а фото с телефона и PDF тяжелее. Здесь только
   * сверка: папка этой машины и объект на месте.
   */
  file_path?: string | null;
}) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicle_id, orgId, "vehicle_not_found");

  const filePath = input.file_path || null;
  if (filePath) await assertUploadedObject(filePath, vehicleDocFolder(orgId, input.vehicle_id));

  const { error } = await supabase.from("vehicle_documents").insert({
    organization_id: orgId,
    vehicle_id: input.vehicle_id,
    doc_type: input.doc_type,
    provider: input.provider ?? null,
    number: input.number ?? null,
    issued_on: input.issued_on ?? null,
    expires_on: input.expires_on ?? null,
    file_path: filePath,
    // Строго четыре страховых поля. Раскрывать клиентский объект нельзя: он
    // перекрыл бы organization_id и vehicle_id, проверенные выше гардом.
  });
  if (error) {
    // Строки не будет — файл без неё никто не найдёт; путь сверен выше.
    if (filePath) await removeUploadedObject(filePath);
    throw new Error(error.message);
  }
  revalidatePath(`/fleet/${input.vehicle_id}`);
  revalidatePath("/reminders");
}

export async function updateVehicleDocument(input: {
  id: string;
  vehicle_id: string;
  doc_type?: VehicleDocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  /** Новый скан, уже загруженный браузером (см. addVehicleDocument). */
  file_path?: string | null;
}) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const patch: Record<string, unknown> = {};
  if (input.doc_type !== undefined) patch.doc_type = input.doc_type;
  if (input.provider !== undefined) patch.provider = input.provider;
  if (input.number !== undefined) patch.number = input.number;
  if (input.issued_on !== undefined) patch.issued_on = input.issued_on;
  if (input.expires_on !== undefined) patch.expires_on = input.expires_on;
  // Страховые поля пишем целиком: смена типа документа должна их обнулять.
  // Через белый список — по той же причине, что и при вставке.
  // Замена скана — новый файл под новым путём (сторадж неизменяем на upload),
  // старый осиротевает: те же соображения доказательности, что у подписей.
  const newPath = input.file_path || null;
  if (newPath) {
    // Папку сверяем с машиной СТРОКИ, а не присланной: иначе скан чужой машины
    // своей же фирмы лёг бы в этот документ.
    const { data: row } = await supabase
      .from("vehicle_documents")
      .select("vehicle_id")
      .eq("id", input.id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!row) throw new ActionError("errRecordGone");
    await assertUploadedObject(newPath, vehicleDocFolder(orgId, row.vehicle_id as string));
    patch.file_path = newPath;
  }
  const { data: updated, error } = await supabase
    .from("vehicle_documents")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error || !updated?.length) {
    if (newPath) await removeUploadedObject(newPath);
    if (error) throw new Error(error.message);
    throw new ActionError("errNoRightsHere");
  }
  revalidatePath(`/fleet/${input.vehicle_id}`);
}

export async function deleteVehicleDocument(input: { id: string; vehicle_id: string }) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: existing } = await supabase
    .from("vehicle_documents")
    .select("file_path, vehicle_id")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  // Сверяем с машиной СТРОКИ: сервисный ключ ниже границ организации не знает.
  if (existing?.file_path) assertVehicleFilePath(existing.file_path, orgId, existing.vehicle_id as string);
  const { data: deleted, error } = await supabase
    .from("vehicle_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!deleted?.length) throw new ActionError("delete_failed");
  if (existing?.file_path) {
    // Удаление объекта в bucket 'documents' в RLS разрешено только
    // org-админам (008), а сюда допускается любой fleet/maintenance-редактор
    // (requireVehicleDocAccess) — используем сервисный клиент, чтобы файл
    // реально исчез, раз строка с file_path уже удалена и на скан больше
    // ничто не ссылается (иначе тихая утечка ретеншена, критично для DSGVO).
    const admin = createAdminClient();
    const { data: removed, error: removeError } = await admin.storage
      .from(STORAGE_BUCKETS.documents)
      .remove([existing.file_path]);
    if (removeError || !removed?.length) {
      // Текст хранилища человеку ничего не говорит и на проде всё равно
      // стирается: кидаем код, у него есть перевод во всех шести локалях.
      console.error("[vehicle-documents] storage remove failed:", removeError?.message);
      throw new ActionError("storage_remove_failed");
    }
  }
  revalidatePath(`/fleet/${input.vehicle_id}`);
  revalidatePath("/reminders");
}
