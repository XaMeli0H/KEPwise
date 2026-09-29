"use client";

// Общий загрузчик «браузер → Storage», мимо server action (лимит тела 2 МБ,
// см. upload-rules.ts). Им пользуются документы машины, файлы полиса и штрафа,
// документы Marktzugang, фото и документы сотрудника.
//
// Фото (в т.ч. HEIC с iPhone) сжимается той же `compressImage`, что у фото
// повреждений: ≤ 500 КБ, 1600 px, JPEG. PDF уходит как есть, до 15 МБ.
//
// Путь строит вызывающий из папки своей сущности (`<org>/<…>/`) — первый
// сегмент organization_id, по нему политика бакета пускает запись (008). Сервер
// потом сверяет путь с той же папкой и что объект на месте
// (`assertUploadedObject`): подсунуть чужой путь нельзя.
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/fleet/photo-upload";
import { discardDirectUpload, type DirectUploadTarget } from "@/lib/actions/uploads";
import {
  checkUploadFile,
  isImageFile,
  storageObjectName,
  type UploadAccept,
} from "@/lib/storage/upload-rules";

export type UploadedFile = {
  /** Путь в бакете — уходит в действие полем `file_path`. */
  path: string;
  /** Исходное имя файла — для скачивания под человеческим именем. */
  name: string;
};

/**
 * Коды ошибок загрузчика. Бросаются как `Error(code)`; перевод — `uploadErrorKey`.
 */
export type UploadErrorCode = "file_too_large" | "file_type_unsupported" | "compress_failed" | "upload_failed";

/** Ключ словаря для кода ошибки загрузчика; `null` — это не ошибка загрузчика. */
export function uploadErrorKey(e: unknown): string | null {
  const code = e instanceof Error ? e.message : "";
  if (code === "file_too_large") return "errFileTooLarge";
  if (code === "file_type_unsupported") return "docFileUnsupported";
  // Не открылось фото — это не сбой сети: «попробуй ещё раз» тут не поможет (29.09).
  if (code === "compress_failed") return "errPhotoUnreadable";
  if (code === "upload_failed") return "errUploadFailed";
  return null;
}

/** Тело загрузки: сжатое фото или PDF как есть. */
export async function prepareUploadBody(
  file: File,
  accept: UploadAccept,
): Promise<{ body: Blob; objectName: string; contentType: string }> {
  const problem = checkUploadFile(file, accept);
  if (problem) throw new Error(problem);
  if (isImageFile(file)) {
    let body: Blob;
    try {
      body = await compressImage(file);
    } catch {
      // Не декодируется (битый файл, экзотический формат) — человеку это
      // «не получилось, попробуй другой файл», а не сырое исключение canvas.
      throw new Error("compress_failed");
    }
    return { body, objectName: storageObjectName(file.name, true), contentType: "image/jpeg" };
  }
  return { body: file, objectName: storageObjectName(file.name, false), contentType: "application/pdf" };
}

/** Кладёт готовое тело в бакет под `folder` (обязан кончаться на «/»). */
export async function uploadBody(
  folder: string,
  body: Blob,
  objectName: string,
  contentType: string,
  bucket = "documents",
): Promise<string> {
  if (!folder.endsWith("/")) throw new Error("upload_failed");
  // Метка времени + случайный хвост: два файла с одним именем за одну
  // миллисекунду (пачка сканов) не отбирают путь друг у друга.
  const path = `${folder}${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${objectName}`;
  const { error } = await createClient()
    .storage.from(bucket)
    .upload(path, body, { contentType, upsert: false });
  if (error) {
    console.error("[direct-upload]", error.message);
    throw new Error("upload_failed");
  }
  return path;
}

/** Проверить, сжать (фото) и загрузить. Возвращает путь и исходное имя. */
export async function uploadDirect(
  folder: string,
  file: File,
  accept: UploadAccept = "image_or_pdf",
  bucket = "documents",
): Promise<UploadedFile> {
  const { body, objectName, contentType } = await prepareUploadBody(file, accept);
  const path = await uploadBody(folder, body, objectName, contentType, bucket);
  return { path, name: file.name };
}

/**
 * Загрузить файл (если выбран) и сохранить запись. Запись отказала — только что
 * загруженный объект убирается (`discardDirectUpload`), ошибка уходит дальше:
 * форма покажет причину, а в бакете не останется файла без строки.
 */
export async function uploadThenSave<T>(opts: {
  file: File | null;
  folder: string;
  accept?: UploadAccept;
  target: DirectUploadTarget;
  entityId?: string | null;
  save: (uploaded: UploadedFile | null) => Promise<T>;
  onUploaded?: () => void;
  /** Своя подготовка тела вместо обычного сжатия (фото сотрудника — квадрат). */
  prepare?: (file: File) => Promise<{ body: Blob; objectName: string; contentType: string }>;
  /** Бакет; по умолчанию documents (лист подписей инструктажа — signatures). */
  bucket?: string;
}): Promise<T> {
  let uploaded: UploadedFile | null = null;
  if (opts.file) {
    const { body, objectName, contentType } = opts.prepare
      ? await opts.prepare(opts.file)
      : await prepareUploadBody(opts.file, opts.accept ?? "image_or_pdf");
    uploaded = {
      path: await uploadBody(opts.folder, body, objectName, contentType, opts.bucket),
      name: opts.file.name,
    };
  }
  opts.onUploaded?.();
  try {
    return await opts.save(uploaded);
  } catch (e) {
    if (uploaded) {
      void discardDirectUpload({ target: opts.target, entityId: opts.entityId ?? null, path: uploaded.path }).catch(
        () => undefined,
      );
    }
    throw e;
  }
}
