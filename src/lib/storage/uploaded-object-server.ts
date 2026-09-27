// Серверная половина прямой загрузки (`direct-upload.ts`): файл уже в бакете,
// действию пришёл только путь. Прежде чем записать его в строку, сверяем:
//   1. путь лежит ровно в папке этой сущности своей организации
//      (`isOwnedObjectPath`) — иначе строка сослалась бы на чужой объект, а
//      удаление строки идёт сервисным ключом и стёрло бы его;
//   2. объект действительно есть (браузер мог не догрузить, прислать выдуманный
//      путь) — «сохранено» без файла хуже честного отказа;
//   3. тип и размер те, что кладёт наш загрузчик (JPEG или PDF до 15 МБ):
//      иное значит загрузку мимо него — такой объект убираем сразу.
//
// Чтение метаданных — сервисным ключом: политика чтения у папок разная
// (incidents, employee-docs), а право на действие проверено гардом до вызова.
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { allowedStoredType, STORED_MAX_BYTES, type UploadAccept } from "@/lib/storage/upload-rules";

/** Имя для скачивания: как у человека, без управляющих знаков, до 200 знаков. */
export function cleanFileName(raw: unknown): string {
  return String(raw ?? "").replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 200);
}

export async function assertUploadedObject(
  path: string,
  prefix: string,
  opts: { accept?: UploadAccept; bucket?: string; maxBytes?: number } = {},
): Promise<void> {
  const { accept = "image_or_pdf", bucket = "documents", maxBytes = STORED_MAX_BYTES } = opts;
  if (typeof path !== "string" || !isOwnedObjectPath(path, prefix)) throw new ActionError("Forbidden");

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }
  const { data, error } = await admin.storage.from(bucket).info(path);
  if (error || !data) {
    // Нет объекта — загрузка не долетела; человек прикладывает файл заново.
    throw new ActionError("errUploadFailed");
  }
  const size = Number(data.size ?? (data.metadata as { size?: number } | undefined)?.size ?? 0);
  const type = data.contentType ?? (data.metadata as { mimetype?: string } | undefined)?.mimetype ?? null;
  if (!allowedStoredType(type, accept) || size <= 0 || size > maxBytes) {
    // Путь свой (проверен выше) — убираем, иначе объект остался бы сиротой.
    await admin.storage.from(bucket).remove([path]);
    throw new ActionError(size > maxBytes ? "file_too_large" : "docFileUnsupported");
  }
}

/**
 * Убрать загруженный объект после неудачной записи строки. Путь уже сверен
 * (`assertUploadedObject`) — служебный ключ здесь доводит до конца отказ, а не
 * расширяет права. Тихо: сбой уборки не должен заслонять настоящую ошибку.
 */
export async function removeUploadedObject(path: string, bucket = "documents"): Promise<void> {
  try {
    const { error } = await createAdminClient().storage.from(bucket).remove([path]);
    if (error) console.error("[upload] orphan not removed:", error.message);
  } catch (e) {
    console.error("[upload] orphan not removed:", e instanceof Error ? e.message : e);
  }
}
