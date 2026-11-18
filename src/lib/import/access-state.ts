// src/lib/import/access-state.ts — что показать человеку на «Импорте» и в «Архиве
// загрузок», когда прав на загрузку нет или их не хватает на всё.
//
// 17.11.2026 (ревью QA): страницы молчали о причине. «Архив» пуст не потому, что
// ничего не грузили, а потому что RLS (`can_use_import_sheet`) пускает по праву
// ПРАВКИ листа, а страница — по просмотру; «Импорт» показывал зону файла тому, кто
// не может загружать, и отказ 403 читался как «файл плохой». Решения вынесены сюда,
// чтобы страницы остались тонкими, а правило — проверяемым.
import type { SessionContext } from "@/types/database";
import { canWrite, editRefusalCode, moduleEditRightIgnoringScope } from "@/lib/auth/session";
import { isPickScope } from "@/lib/auth/scope";

/** Разделы, право правки на которые открывает какой-либо лист загрузки (как в `can_use_import_sheet`). */
const ARCHIVE_MODULES = ["hr", "fleet", "fuel", "inventory", "incidents"] as const;

/** Что видит человек в архиве: все загрузки, часть из них или ни одной. */
export type ArchiveView = "all" | "partial" | "none";

/**
 * Архив фильтрует RLS по ПРАВУ ПРАВКИ листа, без биллинг-гейта (читать архив при
 * подписке «только просмотр» можно). Поэтому смотрим на право, а не на `canEditModule`.
 */
export function importArchiveView(session: SessionContext): ArchiveView {
  const has = ARCHIVE_MODULES.map((m) => moduleEditRightIgnoringScope(session, m));
  if (has.every(Boolean)) return "all";
  return has.some(Boolean) ? "partial" : "none";
}

/** Почему на «Импорте» нет ни одного листа: `ok` — листы есть, мастер показываем. */
export type UploadState = "ok" | "pick_scope" | "read_only" | "no_rights";

/** Ключ текста для состояния без листов; существующие ключи, чтобы не плодить дубли. */
export const UPLOAD_STATE_KEYS: Record<Exclude<UploadState, "ok">, string> = {
  pick_scope: "allLocPickToEdit",
  read_only: "billingReadOnlyBanner",
  no_rights: "errNoRightsHere",
};

/**
 * `allowedCount` — сколько листов дала `allowedImportSections`. Порядок причин:
 * «Все локации» (правка там закрыта для всех, надо выбрать локацию) → подписка
 * «только просмотр» (права есть, закрыта оплата) → просто нет прав.
 */
export function importUploadState(session: SessionContext, allowedCount: number): UploadState {
  if (allowedCount > 0) return "ok";
  if (isPickScope(session)) return "pick_scope";
  if (!canWrite(session) && ARCHIVE_MODULES.some((m) => moduleEditRightIgnoringScope(session, m))) {
    return "read_only";
  }
  return "no_rights";
}

/**
 * Код отказа маршрута разбора файла: у человека с правом при закрытой подписке
 * причина — подписка, а не «нет прав»; в «Всех локациях» — «выбери локацию».
 */
export function analyzeRefusalCode(session: SessionContext | null): string {
  const base = editRefusalCode(session, "forbidden");
  if (!session) return base;
  if (base !== "forbidden") return base;
  return importUploadState(session, 0) === "read_only" ? "subscription_read_only" : "forbidden";
}

/** Причина, по которой откат закрыт правами/подпиской: `null` — права есть. */
export type RollbackAccessBlock = "no_permission" | "subscription_read_only" | null;

/**
 * `hasRight(module)` — право ПРАВКИ без биллинг-гейта, `writable` — подписка
 * позволяет писать. Нет права хотя бы на один затронутый раздел — «нет прав»
 * (подписка тут не при чём); права есть на все, но запись закрыта — подписка.
 * 17.11.2026: админ при «только просмотр» читал «Нет прав на все затронутые разделы».
 */
export function rollbackAccessBlock(
  modules: Iterable<string>,
  hasRight: (module: string) => boolean,
  writable: boolean,
): RollbackAccessBlock {
  for (const m of modules) if (!hasRight(m)) return "no_permission";
  return writable ? null : "subscription_read_only";
}
