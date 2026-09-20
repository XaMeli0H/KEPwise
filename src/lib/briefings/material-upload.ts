"use client";

// Файл материала инструктажа (презентация, памятка) — напрямую в Storage из
// браузера, мимо server action.
//
// Почему мимо: у server actions лимит тела 2 МБ, а презентация на тридцать
// слайдов — 5–15 МБ. Тот же приём, что у документов сотрудника
// (`personnel/document-upload.ts`): путь начинается с organization_id, а
// сервер при записи проверяет префикс — подсунуть чужой путь нельзя.
//
// Файл-сирота при упавшей записи строки — осознанный компромисс, как у
// документов: он никому не виден и не мешает.
import { createClient } from "@/lib/supabase/client";

// 50 МБ — потолок самого хранилища (Supabase Storage), выше поднимать нет смысла:
// файл отобьёт уже оно. Презентация на 30–40 слайдов весит 20–40 МБ, и прежние
// 15 МБ её не пропускали.
export const MATERIAL_MAX_BYTES = 50 * 1024 * 1024;

/** Что разрешаем как материал: PDF и офисные форматы презентаций. */
const ALLOWED = [
  { ext: /\.pdf$/i, type: "application/pdf" },
  { ext: /\.pptx?$/i, type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  { ext: /\.docx?$/i, type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
];

export type UploadedMaterial = { path: string; name: string };

/**
 * Грузит материал и возвращает путь в бакете `documents` плюс исходное имя
 * файла — имя печатается в Nachweis, поэтому сохраняется как есть, а в пути
 * живёт обезвреженная версия.
 */
export async function uploadBriefingMaterial(
  orgId: string,
  file: File,
): Promise<UploadedMaterial> {
  if (file.size > MATERIAL_MAX_BYTES) throw new Error("file_too_large");
  const match = ALLOWED.find((a) => a.ext.test(file.name));
  if (!match) throw new Error("file_type_unsupported");

  const supabase = createClient();
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "material";
  const path = `${orgId}/briefings/${Date.now()}-${safe}`;
  const { error } = await supabase.storage
    .from("documents")
    .upload(path, file, { contentType: file.type || match.type, upsert: false });
  if (error) throw new Error(error.message);
  return { path, name: file.name };
}
