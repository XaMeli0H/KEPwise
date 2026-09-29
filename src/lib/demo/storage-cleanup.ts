// src/lib/demo/storage-cleanup.ts — файлы удалённой демо-компании (212).
//
// `delete_organization_cascade` стирает строки, но не объекты Storage: подписи,
// сканы, вложения чата и выгрузки остались бы висеть под `<orgId>/…` каждой ночной
// компании. Здесь — явный список бакетов, ключом которых служит id организации
// (первая папка пути), и рекурсивный постраничный обход каждой такой папки.
//
// Список ЯВНЫЙ, а не «все бакеты»: общий бакет (библиотека инструктажей) ключуется
// не организацией, и чистить его по id демо значило бы полагаться на то, что там
// случайно нет папки с таким именем. Сторож `buckets.test.ts` падает, когда миграция
// заводит бакет, не отнесённый ни к одному из двух списков.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Бакеты, где первая папка пути — id организации (политики `storage.foldername(name)[1]`). */
export const ORG_KEYED_BUCKETS = [
  "vehicle-photos",
  "damage-photos",
  "documents",
  "invoices",
  "signatures",
  "reports",
  "imports",
  "report-exports",
  "chat",
  "ma-exports",
] as const;

/** Общие бакеты: не принадлежат организации, демо-сброс их не трогает НИКОГДА. */
export const SHARED_BUCKETS = ["briefing-templates"] as const;

const PAGE = 100;
const REMOVE_CHUNK = 100;

/** Все объекты под префиксом (рекурсивно, постранично). Папки в листинге — с `id: null`. */
async function listRecursive(admin: SupabaseClient, bucket: string, prefix: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [prefix];
  while (folders.length) {
    const folder = folders.pop() as string;
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await admin.storage
        .from(bucket)
        .list(folder, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`storage list ${bucket}/${folder}: ${error.message}`);
      const rows = data ?? [];
      for (const row of rows) {
        const path = `${folder}/${row.name}`;
        if (row.id === null) folders.push(path);
        else files.push(path);
      }
      if (rows.length < PAGE) break;
    }
  }
  return files;
}

/** Удалить все файлы организации во всех бакетах из списка. Возвращает число удалённых. */
export async function removeOrgStorage(admin: SupabaseClient, orgId: string): Promise<number> {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new Error(`storage cleanup: bad org id ${orgId}`);
  let removed = 0;
  for (const bucket of ORG_KEYED_BUCKETS) {
    const files = await listRecursive(admin, bucket, orgId);
    for (let i = 0; i < files.length; i += REMOVE_CHUNK) {
      const chunk = files.slice(i, i + REMOVE_CHUNK);
      const { data, error } = await admin.storage.from(bucket).remove(chunk);
      if (error) throw new Error(`storage remove ${bucket}: ${error.message}`);
      removed += data?.length ?? 0;
    }
  }
  return removed;
}
