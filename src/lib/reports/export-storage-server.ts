// Временные выгрузки отчётов в Storage (бакет report-exports, миграция 150).
//
// Файл досье живёт сутки: route handler кладёт его сервисным ключом и отдаёт
// подписанную ссылку. Уборка двумя путями, одной функцией:
//   1. при следующей выгрузке той же организации (export-server.ts);
//   2. ночным кроном /api/platform/subscriptions-sweep по всем организациям — иначе
//      у компании, переставшей выгружать, файлы лежали бы бессрочно.
// Отдельный крон не заводим: на Vercel Hobby 2 слота, оба заняты.
// Наилучшее усилие: ошибка пишется в лог и в результат, но не бросается.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Приватный bucket (миграция 150): политик для пользователей нет, всё — сервисным ключом. */
export const REPORT_EXPORTS_BUCKET = "report-exports";
/** Файлы старше суток удаляются. */
export const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

const LIST_PAGE = 100;
/** Страниц на один префикс: 5000 объектов за проход, остальное — в следующий. */
const LIST_MAX_PAGES = 50;

type StorageDb = Pick<SupabaseClient, "storage">;
export type ExportsBucket = ReturnType<StorageDb["storage"]["from"]>;

export type StaleCleanup = { removed: number; error: string | null };

/**
 * Уборка под одним префиксом (`<org>/dossier`): всё старше суток. Сначала собираем
 * пути страницами (список по created_at, от старых), потом удаляем пачками: удаление
 * посреди обхода сдвинуло бы offset.
 */
export async function removeStaleExports(bucket: ExportsBucket, prefix: string, now: Date): Promise<StaleCleanup> {
  let removed = 0;
  try {
    const cutoff = now.getTime() - EXPORT_TTL_MS;
    const stale: string[] = [];
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const { data, error } = await bucket.list(prefix, {
        limit: LIST_PAGE,
        offset: page * LIST_PAGE,
        sortBy: { column: "created_at", order: "asc" },
      });
      if (error) throw new Error(`list: ${error.message}`);
      const rows = data ?? [];
      let reachedFresh = false;
      for (const f of rows) {
        // Папки приходят без created_at — пропускаем.
        if (!f.created_at) continue;
        if (Date.parse(f.created_at) >= cutoff) {
          reachedFresh = true;
          break;
        }
        stale.push(`${prefix}/${f.name}`);
      }
      if (reachedFresh || rows.length < LIST_PAGE) break;
    }
    for (let i = 0; i < stale.length; i += LIST_PAGE) {
      const chunk = stale.slice(i, i + LIST_PAGE);
      const { error } = await bucket.remove(chunk);
      if (error) throw new Error(`remove: ${error.message}`);
      removed += chunk.length;
    }
    return { removed, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[reports/exports] cleanup:", message);
    return { removed, error: message };
  }
}

export type ReportExportsSweep = { orgs: number; removed: number; errors: string[] };

/**
 * Ночной проход по всем организациям: верхний уровень бакета — папки `<org>`, в каждой
 * убираем `<org>/dossier/` старше суток. Число страниц ограничено; ошибка одной
 * организации не останавливает остальные и не роняет крон.
 */
export async function sweepReportExports(db: StorageDb, now: Date = new Date()): Promise<ReportExportsSweep> {
  const result: ReportExportsSweep = { orgs: 0, removed: 0, errors: [] };
  try {
    const bucket = db.storage.from(REPORT_EXPORTS_BUCKET);
    const orgs: string[] = [];
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const { data, error } = await bucket.list("", {
        limit: LIST_PAGE,
        offset: page * LIST_PAGE,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new Error(`list: ${error.message}`);
      const rows = data ?? [];
      // Папка в ответе Storage — запись без id; файлов в корне бакета быть не должно.
      for (const f of rows) if (f.id == null && f.name && !f.name.includes("/")) orgs.push(f.name);
      if (rows.length < LIST_PAGE) break;
    }
    // Префиксы всех выгрузок: досье машины и ведомость инструктажа. Новый вид
    // выгрузки надо добавлять сюда же — иначе его файлы копятся бессрочно у
    // компании, которая перестала выгружать (а ночной проход единственный, кто
    // за такими и убирает).
    for (const org of orgs) {
      result.orgs++;
      for (const prefix of [`${org}/dossier`, `${org}/briefing`, `${org}/marktzugang`]) {
        const r = await removeStaleExports(bucket, prefix, now);
        result.removed += r.removed;
        if (r.error) result.errors.push(`${prefix}: ${r.error}`);
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[reports/exports] sweep:", message);
    result.errors.push(message);
  }
  return result;
}
