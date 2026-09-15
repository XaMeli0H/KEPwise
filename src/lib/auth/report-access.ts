// Право «Отчёты» (спек досье машины § 8, решения владельца 9, 12, 13 от 15.09).
//
// Право открывает досье и выгрузки целиком, в обход прав модулей: данные читаются
// сервисным ключом ПОСЛЕ этого гарда. Поэтому граница здесь — единственная защита:
// только локации, где человек состоит; у провайдера — организация открытой сессии
// поддержки. Наблюдатель провайдера не выгружает ничего (массовая выгрузка данных клиента).
//
// Платформенный админ ограничен только когда он НАБЛЮДАТЕЛЬ в чужой орге
// (`observerMode`, см. `canAdmin`/`canEditModule` в src/lib/auth/session.ts) — тогда
// без открытой сессии поддержки экспорт закрыт целиком. Внутри своей же организации
// (обычное членство, `observerMode` = false) для него действует та же ветка по
// членству, что и для любого другого человека — округление 1 (round 1): раньше
// `if (isPlatformAdmin) return supportMode` закрывало отчёты и владельцу-платформе
// в собственной компании, где он ничем не наблюдатель.
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";

export function canExportReports(session: SessionContext): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  const m = session.membership;
  if (!m) return false;
  const level = (m.module_access as Record<string, unknown> | null)?.reports;
  return Boolean(m.is_owner || m.module_access?.admin === "edit" || level === "view" || level === "edit");
}

export function allowedReportOrgIds(session: SessionContext): string[] {
  if (session.isPlatformAdmin && session.observerMode) {
    return session.supportMode && session.organization ? [session.organization.id] : [];
  }
  if (!session.membership) return [];
  return session.depots.map((d) => d.id);
}

export type ExportReader = "user" | "service" | "forbidden";

/**
 * Какой клиент читает данные выгрузки модуля.
 * - Наблюдатель провайдера без сессии поддержки — отказ целиком, даже там, где
 *   `hasModuleAccess` разрешает обычный просмотр: массовая выгрузка — не то же
 *   самое, что посмотреть экран (round 1, находка ревью).
 * - Право модуля (или админ, или провайдер в сессии поддержки / в своей
 *   организации) — обычный клиент: RLS как сегодня, больничные провайдеру
 *   закрывает миграция 038.
 * - Только право «Отчёты» — сервисный ключ, если активная организация в границе.
 */
export function chooseExportReader(session: SessionContext, module: string): ExportReader {
  if (!session.organization) return "forbidden";
  if (session.isPlatformAdmin && session.observerMode && !session.supportMode) return "forbidden";
  if (isAdmin(session) || hasModuleAccess(session, module)) return "user";
  if (!canExportReports(session)) return "forbidden";
  return allowedReportOrgIds(session).includes(session.organization.id) ? "service" : "forbidden";
}
