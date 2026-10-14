// src/lib/complaints/files-server.ts — ссылки на файлы жалобы (фото бумаг, файлы ленты).
//
// Жалоба уезжает с водителем в другое депо, а файлы остаются под `<старое депо>/complaints/`
// (М7). Политика Storage смотрит на первый сегмент пути, поэтому сессия человека из нового
// депо такие ссылки не подписывает, и файлы молча пропадали бы. Подписываем служебным
// ключом, но только после гарда страницы и чтения строки жалобы СВОЕЙ организации и только
// пути из папок жалоб локаций своей компании (`deletableComplaintPaths`: один сегмент после
// `<org>/complaints/`, без «..»). Чужую фирму так не открыть.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { deletableComplaintPaths } from "./photo-paths";

type OrgLike = Parameters<typeof companyOrgIdsOf>[0];

export async function signComplaintFiles(org: OrgLike, paths: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return map;
  const allowed = deletableComplaintPaths(unique, await companyOrgIdsOf(org));
  if (!allowed.length) return map;
  const { data } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).createSignedUrls(allowed, 3600);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}
