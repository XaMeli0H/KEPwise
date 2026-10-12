// Документы покупки оборудования мастерской (256): приложить и открыть.
//
// Журнал только дописывается: файл не заменяют и не стирают — нужен ещё документ, его
// прикладывают вторым; отмены файла нет, из работы убирают предмет целиком (владелец, 12.10).
// Браузер кладёт файл в бакет сам (лимит тела действия 2 МБ), сюда приходит только путь:
// он сверяется с папкой ЭТОГО предмета на СВОЕЙ фирме и с тем, что объект на месте.
"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { isUuid } from "@/lib/fuel-audit/validate";
import { assertUploadedObject, cleanFileName, removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { equipmentFileFolder } from "@/lib/workshop/equipment-files";
import {
  hasWorkshopEditRight,
  requireWorkshopAccess,
  requireWorkshopEdit,
  workshopCompanyId,
} from "@/lib/workshop/require-server";
import { ActionError } from "./action-error";
import { explainDbError } from "./explain-error";

type Result = { ok: boolean; error?: string };

/** Срок временной ссылки, секунд: ссылка берётся по нажатию, а не при отрисовке списка. */
const FILE_URL_TTL_S = 600;

function dbError(error: { message: string; code?: string }): string {
  console.error("[workshop files]", error.message);
  return explainDbError(error);
}

function rowId(value: unknown): string {
  if (!isUuid(value)) throw new ActionError("not_found");
  return value;
}

/** Записать уже загруженный файл в журнал предмета. Отказ записи — объект убирается. */
export async function addEquipmentFile(input: {
  equipmentId: string;
  path: string;
  fileName: string;
}): Promise<Result> {
  const session = await requireWorkshopEdit();
  const equipmentId = rowId(input.equipmentId);
  const companyId = workshopCompanyId(session);
  const supabase = await createClient();
  // Предмет своей фирмы и виден человеку: иначе папка в пути — чужая.
  const { data: eq, error: readError } = await supabase
    .from("workshop_equipment")
    .select("id")
    .eq("id", equipmentId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (readError) return { ok: false, error: dbError(readError) };
  if (!eq) return { ok: false, error: "notFound" };
  await assertUploadedObject(input.path, equipmentFileFolder(companyId, equipmentId));
  const { error } = await supabase.from("workshop_equipment_files").insert({
    company_id: companyId,
    equipment_id: equipmentId,
    file_path: input.path,
    file_name: cleanFileName(input.fileName),
    recorded_by: session.userId,
  });
  if (error) {
    // Путь сверен выше и ни одной строкой не занят — иначе вставку остановил бы уникальный индекс
    // (23505), и тогда объект принадлежит той строке: его не трогаем.
    if (error.code !== "23505") await removeUploadedObject(input.path);
    return { ok: false, error: dbError(error) };
  }
  revalidatePath("/workshop", "layout");
  return { ok: true };
}

/**
 * Убрать свою загрузку, которая так и не легла в журнал (сеть оборвалась на ответе, запись
 * отказала). Без платёжного барьера — это уборка, а не запись. Файл, на который ссылается
 * строка, не трогается никогда; отказ тихий: лучше сирота, чем потерянный документ.
 */
export async function discardEquipmentUpload(input: { equipmentId: string; path: string }): Promise<{ ok: boolean }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session) || !isUuid(input.equipmentId) || typeof input.path !== "string") return { ok: false };
  if (!(await hasWorkshopEditRight(session))) return { ok: false };
  const companyId = workshopCompanyId(session);
  if (!isOwnedObjectPath(input.path, equipmentFileFolder(companyId, input.equipmentId))) return { ok: false };
  try {
    const admin = createAdminClient();
    const { data: used, error } = await admin
      .from("workshop_equipment_files")
      .select("id")
      .eq("file_path", input.path)
      .limit(1);
    if (error || (used ?? []).length > 0) return { ok: false };
    const { error: removeError } = await admin.storage.from(STORAGE_BUCKETS.documents).remove([input.path]);
    return { ok: !removeError };
  } catch {
    return { ok: false };
  }
}

/**
 * Временная ссылка на файл — по нажатию. Строку читает ПОЛЬЗОВАТЕЛЬСКИЙ клиент (RLS: право
 * «Мастерская» в фирме), путь берётся из строки и ещё раз сверяется с папкой её предмета —
 * служебный ключ подписывает только то, что лежит там, где положено.
 */
export async function equipmentFileUrl(fileId: string): Promise<{ url: string | null; name: string }> {
  const session = await requireWorkshopAccess();
  const id = rowId(fileId);
  const companyId = workshopCompanyId(session);
  const supabase = await createClient();
  const { data: file } = await supabase
    .from("workshop_equipment_files")
    .select("equipment_id, file_path, file_name")
    .eq("id", id)
    .eq("company_id", companyId)
    .maybeSingle();
  const path = file?.file_path as string | undefined;
  if (!file || !path || !isOwnedObjectPath(path, equipmentFileFolder(companyId, file.equipment_id as string))) {
    return { url: null, name: "" };
  }
  try {
    const { data } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .createSignedUrl(path, FILE_URL_TTL_S);
    return { url: data?.signedUrl ?? null, name: (file.file_name as string) || "" };
  } catch {
    return { url: null, name: "" };
  }
}
