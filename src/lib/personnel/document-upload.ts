"use client";

// Файл документа сотрудника: фото (в т.ч. HEIC с iPhone) или PDF — напрямую в
// Storage из браузера, мимо server action.
//
// Почему мимо: у server actions лимит тела 2 МБ (next.config, bodySizeLimit),
// а скан договора на шесть страниц — 3–8 МБ. Фото сжимаем той же
// `compressImage`, что у повреждений (≤ 500 КБ, 1600 px); PDF уходит как есть,
// до 15 МБ. Путь начинается с organization_id — изоляция бакетом (008); префикс
// employee-docs/ (не employees/ — там фото) читают роли с правом на
// документы сотрудника (121).
//
// Сирота в бакете при упавшей записи строки — тот же компромисс, что у фото
// повреждений: файл без строки никому не виден и не мешает.
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/fleet/photo-upload";

export const DOC_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Папка в бакете documents. employee-docs/ — документы сотрудника (121, читают
 * hr/fleet/scheduling/compliance); sick-notes/ — сканы Krankenschein (182):
 * данные о здоровье, читают только hr и scheduling, провайдер — никогда.
 */
export type EmployeeFilePrefix = "employee-docs" | "sick-notes";

function isImage(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name);
}

/** Сжимает (если картинка) и грузит; возвращает путь в бакете documents. */
export async function uploadEmployeeDocumentFile(
  orgId: string,
  employeeId: string,
  file: File,
  prefix: EmployeeFilePrefix = "employee-docs",
): Promise<string> {
  if (file.size > DOC_MAX_BYTES) throw new Error("file_too_large");
  const supabase = createClient();
  let blob: Blob = file;
  let name = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "scan";
  let contentType = file.type || "application/octet-stream";
  if (isImage(file)) {
    blob = await compressImage(file);
    name = name.replace(/\.[^.]+$/, "") + ".jpg";
    contentType = "image/jpeg";
  } else if (!/pdf$/i.test(contentType) && !/\.pdf$/i.test(name)) {
    throw new Error("file_type_unsupported");
  } else {
    contentType = "application/pdf";
  }
  const path = `${orgId}/${prefix}/${employeeId}/${Date.now()}-${name}`;
  const { error } = await supabase.storage
    .from("documents")
    .upload(path, blob, { contentType, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}
