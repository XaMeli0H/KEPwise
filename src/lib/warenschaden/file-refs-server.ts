// src/lib/warenschaden/file-refs-server.ts — какие файлы Warenschaden ещё на что-то ссылаются,
// и уборка тех, на которые не ссылается никто.
//
// Копия правила жалоб (complaints/file-refs-server.ts): файлы удаляет служебный ключ, а пути
// лежат в строках, которые человек пишет сам. Комментарий с путём ЧУЖОГО файла (другого
// требования, месяца) после отмены стёр бы этот файл. Перед удалением убираем каждый путь,
// на который ещё ссылается любое требование (бумаги, подпись, лист долей), комментарий или
// месяц компании. Не удалось проверить — не удаляем ничего. Без "use server": вызывается
// изнутри уже проверенных экшенов.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { strictCompanyOrgIds } from "@/lib/complaints/file-refs-server";

type AdminDb = Pick<ReturnType<typeof createAdminClient>, "from">;
type Row = Record<string, string[] | null>;

/** Сколько путей в одном `ov`-фильтре: длинный список не влезает в адрес запроса. */
const PATHS_PER_QUERY = 50;

/** Таблица и её колонки-массивы путей. */
const REFS: { table: string; columns: string[] }[] = [
  { table: "warenschaden_claims", columns: ["source_file_paths", "proof_file_paths", "split_file_paths"] },
  { table: "warenschaden_comments", columns: ["file_paths"] },
  { table: "warenschaden_months", columns: ["file_paths"] },
];

/**
 * Пути из `paths`, на которые не ссылается ни одна строка Warenschaden в `companyOrgIds`.
 * Вызывать ПОСЛЕ записи (удалённая строка и очищенная колонка своих ссылок уже не держат).
 * Ошибка чтения — пустой список.
 */
export async function unreferencedWarenschadenPaths(
  db: AdminDb,
  companyOrgIds: readonly string[],
  paths: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length || !companyOrgIds.length) return [];
  const used = new Set<string>();
  try {
    for (let i = 0; i < unique.length; i += PATHS_PER_QUERY) {
      const part = unique.slice(i, i + PATHS_PER_QUERY);
      // Точное пересечение массивов (`&&`) и ВСЕ строки страницами: потолок PostgREST в
      // 1000 строк без ошибки иначе молча скрыл бы ссылку, и файл был бы стёрт.
      const reads = REFS.flatMap(({ table, columns }) =>
        columns.map((column) =>
          readAll<Row>(
            (from, to) =>
              // Имя колонки из списка выше, а не из ввода; типы PostgREST по нему не выводятся.
              db
                .from(table)
                .select(column)
                .in("organization_id", [...companyOrgIds])
                .overlaps(column, part)
                .order("id")
                .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
          ).then((r) => ({ ...r, column })),
        ),
      );
      const results = await Promise.all(reads);
      const failed = results.find((r) => r.error);
      if (failed) {
        console.error("[warenschaden] file reference check failed, nothing removed:", failed.error?.message);
        return [];
      }
      for (const r of results) {
        for (const row of r.data) for (const p of row[r.column] ?? []) used.add(p);
      }
    }
  } catch (e) {
    console.error("[warenschaden] file reference check failed, nothing removed:", e instanceof Error ? e.message : e);
    return [];
  }
  return unique.filter((p) => !used.has(p));
}

/**
 * Уборка файлов служебным ключом — после гарда и после записи, только пути, которые
 * вызывающий уже отфильтровал `deletableWarenschadenPaths`, и только те, на которые больше
 * никто не ссылается. Строка уже записана и в журнале: сбой уборки пишется в лог, а не
 * роняет сделанное действие (осиротевший файл безвреден, стёртый чужой — нет).
 */
export async function removeWarenschadenFiles(paths: string[], org: { id: string; parent_id?: string | null }) {
  if (!paths.length) return;
  try {
    const admin = createAdminClient();
    // Список локаций — строго: при сбое не смотреть в соседние депо значило бы стереть их файл.
    const scope = await strictCompanyOrgIds(admin, org);
    if (!scope) {
      console.error("[warenschaden] company scope unknown, nothing removed");
      return;
    }
    const free = await unreferencedWarenschadenPaths(admin, scope, paths);
    if (!free.length) return;
    const { error } = await admin.storage.from(STORAGE_BUCKETS.documents).remove(free);
    if (error) console.error("[warenschaden] file cleanup failed:", error.message);
  } catch (e) {
    console.error("[warenschaden] file cleanup failed:", e instanceof Error ? e.message : e);
  }
}
