// src/lib/storage/client.ts
import { createClient } from "@/lib/supabase/server";
import { buildStoragePath, type StorageBucket } from "./paths";

export async function uploadToBucket(
  bucket: StorageBucket,
  organizationId: string,
  entityId: string,
  file: File,
): Promise<string> {
  const supabase = await createClient();
  const path = buildStoragePath(organizationId, entityId, file.name);
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, { upsert: false });
  if (error) {
    throw new Error(`storage upload failed: ${error.message}`);
  }
  return path;
}

/** Подписанные URL пачкой → Map<path, url>. Битые/недоступные ключи пропускаются. */
export async function getSignedUrls(
  bucket: StorageBucket,
  paths: string[],
  expiresInSeconds = 3600,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return map;
  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, expiresInSeconds);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}

export async function getSignedUrl(
  bucket: StorageBucket,
  path: string,
  expiresInSeconds = 3600,
): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);
  if (error || !data) {
    throw new Error(`signed url failed: ${error?.message ?? "no data"}`);
  }
  return data.signedUrl;
}
