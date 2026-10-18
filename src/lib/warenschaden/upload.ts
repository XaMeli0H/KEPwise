"use client";

// Файлы Warenschaden: уже готовый Blob → приватный bucket `documents` по пути
// <org_id>/warenschaden/<uuid>.<ext>. Изоляция per-org — политиками Storage
// (первый сегмент пути = organization_id).
import { createClient } from "@/lib/supabase/client";

function extOf(blob: Blob): string {
  if (blob.type === "application/pdf") return "pdf";
  if (blob.type.startsWith("image/")) return "jpg";
  return "bin";
}

export async function uploadWarenschadenFile(orgId: string, blob: Blob, ext?: string): Promise<string> {
  const path = `${orgId}/warenschaden/${crypto.randomUUID()}.${ext ?? extOf(blob)}`;
  const supabase = createClient();
  const { error } = await supabase.storage
    .from("documents")
    .upload(path, blob, { contentType: blob.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(`storage: ${error.message}`);
  return path;
}

/** Бумаги и фото: картинки сжимаем, PDF — как есть. */
export async function uploadWarenschadenFiles(orgId: string, files: readonly File[]): Promise<string[]> {
  const { compressImage } = await import("@/lib/fleet/photo-upload");
  const paths: string[] = [];
  for (const file of files) {
    const blob: Blob = file.type.startsWith("image/") ? await compressImage(file) : file;
    paths.push(await uploadWarenschadenFile(orgId, blob));
  }
  return paths;
}
