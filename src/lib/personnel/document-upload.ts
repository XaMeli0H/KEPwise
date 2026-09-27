"use client";

// Файл документа сотрудника: фото (в т.ч. HEIC с iPhone) или PDF — напрямую в
// Storage из браузера, мимо server action.
//
// Почему мимо: у server actions лимит тела 2 МБ (next.config, bodySizeLimit),
// а скан договора на шесть страниц — 3–8 МБ. Загрузчик общий для всех форм с
// файлами (`storage/direct-upload.ts`): фото сжимается (≤ 500 КБ, 1600 px),
// PDF уходит как есть, до 15 МБ. Путь начинается с organization_id — изоляция
// бакетом (008); префикс employee-docs/ (не employees/ — там фото) читают роли
// с правом на документы сотрудника (121).
//
// Файл, загруженный и не закреплённый строкой, убирает форма
// (`useDocumentUpload` → discardUploadedEmployeeFile).
import { uploadDirect } from "@/lib/storage/direct-upload";

/**
 * Папка в бакете documents. employee-docs/ — документы сотрудника (121, читают
 * hr/fleet/scheduling/compliance); sick-notes/ — сканы Krankenschein (182):
 * данные о здоровье, читают только hr и scheduling, провайдер — никогда.
 */
export type EmployeeFilePrefix = "employee-docs" | "sick-notes";

/** Сжимает (если картинка) и грузит; возвращает путь в бакете documents. */
export async function uploadEmployeeDocumentFile(
  orgId: string,
  employeeId: string,
  file: File,
  prefix: EmployeeFilePrefix = "employee-docs",
): Promise<string> {
  const { path } = await uploadDirect(`${orgId}/${prefix}/${employeeId}/`, file, "image_or_pdf");
  return path;
}
