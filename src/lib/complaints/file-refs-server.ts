// src/lib/complaints/file-refs-server.ts — какие файлы жалоб ещё на что-то ссылаются.
//
// Файлы жалоб удаляет служебный ключ (удаление жалобы, отмена комментария). Пути приходят
// из строк, а строку комментария человек пишет сам: комментарий с путём ЧУЖОГО фото (другой
// жалобы или другого комментария) после отмены стёр бы этот файл. Поэтому перед удалением
// убираем каждый путь, на который ещё ссылается любая жалоба (`source_photo_paths`) или
// любой комментарий (`file_paths`) компании. Не удалось проверить — не удаляем ничего:
// осиротевший файл безвреден, стёртый чужой — нет. Без "use server": вызывается изнутри
// уже проверенных экшенов.
import type { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";

type AdminDb = Pick<ReturnType<typeof createAdminClient>, "from">;
type AdminRpc = Pick<ReturnType<typeof createAdminClient>, "rpc">;

/**
 * Локации компании для проверки ссылок — строго. `companyOrgIdsOf` при сбое молча сужает
 * список до одной организации; для проверки «на файл никто не ссылается» это значит не
 * посмотреть в соседние депо и стереть их файл. Здесь сбой или пустой ответ — `null`,
 * и вызывающий не удаляет ничего.
 */
export async function strictCompanyOrgIds(
  db: AdminRpc,
  org: { id: string; parent_id?: string | null },
): Promise<string[] | null> {
  try {
    const { data, error } = await db.rpc("company_org_ids", { p_company: org.parent_id ?? org.id });
    const ids = (data ?? []) as string[];
    if (error || !ids.length || !ids.includes(org.id)) return null;
    return ids;
  } catch {
    return null;
  }
}

/** Сколько путей в одном `ov`-фильтре: длинный список не влезает в адрес запроса. */
const PATHS_PER_QUERY = 50;

/**
 * Пути из `paths`, на которые не ссылается ни одна жалоба и ни один комментарий в
 * `companyOrgIds`. Вызывать ПОСЛЕ записи (удалённая жалоба и отменённый комментарий
 * своих ссылок уже не держат). Ошибка чтения — пустой список.
 */
export async function unreferencedComplaintPaths(
  db: AdminDb,
  companyOrgIds: readonly string[],
  paths: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return [];
  if (!companyOrgIds.length) return [];
  const used = new Set<string>();
  try {
    for (let i = 0; i < unique.length; i += PATHS_PER_QUERY) {
      const part = unique.slice(i, i + PATHS_PER_QUERY);
      // Точное пересечение массивов (`&&`) и ВСЕ строки страницами: потолок PostgREST в
      // 1000 строк без ошибки иначе молча скрыл бы ссылку, и файл был бы стёрт.
      const [byComplaint, byComment] = await Promise.all([
        readAll<{ source_photo_paths: string[] | null }>((from, to) =>
          db
            .from("complaints")
            .select("source_photo_paths")
            .in("organization_id", [...companyOrgIds])
            .overlaps("source_photo_paths", part)
            .order("id")
            .range(from, to),
        ),
        readAll<{ file_paths: string[] | null }>((from, to) =>
          db
            .from("complaint_comments")
            .select("file_paths")
            .in("organization_id", [...companyOrgIds])
            .overlaps("file_paths", part)
            .order("id")
            .range(from, to),
        ),
      ]);
      if (byComplaint.error || byComment.error) {
        console.error(
          "[complaints] file reference check failed, nothing removed:",
          byComplaint.error?.message ?? byComment.error?.message,
        );
        return [];
      }
      for (const r of byComplaint.data) {
        for (const p of r.source_photo_paths ?? []) used.add(p);
      }
      for (const r of byComment.data) {
        for (const p of r.file_paths ?? []) used.add(p);
      }
    }
  } catch (e) {
    console.error("[complaints] file reference check failed, nothing removed:", e instanceof Error ? e.message : e);
    return [];
  }
  return unique.filter((p) => !used.has(p));
}
