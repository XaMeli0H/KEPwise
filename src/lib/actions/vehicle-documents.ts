// src/lib/actions/vehicle-documents.ts
"use server";

import { revalidatePath } from "next/cache";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { assertOwned } from "./ownership";
import type { VehicleDocumentType } from "@/types/database";

// Как у остальных сканов документов в проекте (pqkep.ts) — фото/PDF, до 15 МБ.
const DOC_MAX_BYTES = 15 * 1024 * 1024;

async function requireVehicleDocAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "fleet") ||
    canEditModule(session, "maintenance");
  if (!ok) throw new ActionError("Forbidden");
  return session;
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function uploadDocScan(
  supabase: Supabase,
  orgId: string,
  vehicleId: string,
  file: File,
): Promise<string> {
  if (file.size > DOC_MAX_BYTES) throw new ActionError("file_too_large");
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "scan";
  const path = `${orgId}/${vehicleId}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

/**
 * Путь скана — только под своей машиной: `<org>/<vehicle>/<имя>`. Удаление
 * ниже идёт сервисным ключом, поэтому строка не должна уметь ссылаться на
 * чужой объект бакета (документы сотрудников, снапшоты, другая организация).
 */
function assertVehicleFilePath(path: string, orgId: string, vehicleId: string) {
  if (!isOwnedObjectPath(path, `${orgId}/${vehicleId}/`)) throw new ActionError("Forbidden");
}

export async function addVehicleDocument(input: {
  vehicle_id: string;
  doc_type: VehicleDocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  file_path?: string | null;
  file?: File | null;
}) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicle_id, orgId, "vehicle_not_found");

  let filePath = input.file_path ?? null;
  if (filePath) assertVehicleFilePath(filePath, orgId, input.vehicle_id);
  if (input.file && input.file.size > 0) {
    filePath = await uploadDocScan(supabase, orgId, input.vehicle_id, input.file);
  }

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
  if (error) throw new Error(error.message);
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
  file?: File | null;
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
  if (input.file && input.file.size > 0) {
    patch.file_path = await uploadDocScan(supabase, orgId, input.vehicle_id, input.file);
  }
  const { error } = await supabase
    .from("vehicle_documents")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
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
