// src/lib/warenschaden/files-server.ts — ссылки на файлы Warenschaden (бумаги Auftraggeber, подписи, листы долей).
//
// Как у жалоб (complaints/files-server.ts): требование уезжает с водителем в другое депо, а файлы
// остаются под `<старое депо>/warenschaden/`, и сессия нового депо их не подпишет. Подписываем
// служебным ключом, но только после гарда страницы и только пути из папок Warenschaden локаций
// своей компании (`deletableWarenschadenPaths`: один сегмент после `<org>/warenschaden/`, без «..»).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { deletableWarenschadenPaths } from "./paths";

type OrgLike = Parameters<typeof companyOrgIdsOf>[0];

export async function signWarenschadenFiles(org: OrgLike, paths: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return map;
  const allowed = deletableWarenschadenPaths(unique, await companyOrgIdsOf(org));
  if (!allowed.length) return map;
  const { data, error } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).createSignedUrls(allowed, 3600);
  if (error) console.error("[warenschaden] sign failed:", error.message);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}
