// src/lib/signatures/upload-server.ts — загрузка PNG подписи в бакет `signatures`
// под пользователем (общая для передач карт и подписей пересчёта «Инвентаря»).
//
// Под ПОЛЬЗОВАТЕЛЬСКИМ клиентом: политики бакета решают, куда человеку можно
// писать (у пересчёта — только пока он открыт и только участнику фирмы, 223).
// `upsert: false` — подпись улика, перезаписывать её нельзя никогда; путь
// поэтому несёт метку времени.
import "server-only";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * PNG подписи в бакет signatures; `{ path: null }` — подписи не было (пустой
 * dataUrl). Ошибка — словарный код: `errSignatureInvalid` (не PNG, пусто, лишние
 * символы) или `error` (хранилище отказало; причина — в логе с `label`).
 */
export async function uploadSignature(
  supabase: Db,
  path: string,
  dataUrl: string | null | undefined,
  label: string,
): Promise<{ path: string | null } | { error: string }> {
  if (!dataUrl) return { path: null };
  const png = parseSignatureDataUrl(dataUrl);
  if (!png) return { error: "errSignatureInvalid" };
  const { error: upErr } = await supabase.storage
    .from(STORAGE_BUCKETS.signatures)
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (upErr) {
    console.error(`${label} upload:`, upErr.message);
    return { error: "error" };
  }
  return { path };
}
