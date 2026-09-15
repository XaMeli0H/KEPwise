// Право «Отчёты» (спек досье машины § 8, решения владельца 9, 12, 13 от 15.09).
//
// Право открывает досье и выгрузки целиком, в обход прав модулей: данные читаются
// сервисным ключом ПОСЛЕ этого гарда. Поэтому граница здесь — единственная защита:
// только локации, где человек состоит; у провайдера — организация открытой сессии
// поддержки. Наблюдатель провайдера не выгружает ничего (массовая выгрузка данных клиента).
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";

export function canExportReports(session: SessionContext): boolean {
  if (session.isPlatformAdmin) return session.supportMode;
  const m = session.membership;
  if (!m) return false;
  const level = (m.module_access as Record<string, unknown> | null)?.reports;
  return Boolean(m.is_owner || m.module_access?.admin === "edit" || level === "view" || level === "edit");
}

export function allowedReportOrgIds(session: SessionContext): string[] {
  if (session.isPlatformAdmin) {
    return session.supportMode && session.organization ? [session.organization.id] : [];
  }
  if (!session.membership) return [];
  return session.depots.map((d) => d.id);
}

export type ExportReader = "user" | "service" | "forbidden";

/**
 * Какой клиент читает данные выгрузки модуля.
 * - Право модуля (или админ, или провайдер) — обычный клиент: RLS как сегодня,
 *   больничные провайдеру закрывает миграция 038.
 * - Только право «Отчёты» — сервисный ключ, если активная организация в границе.
 */
export function chooseExportReader(session: SessionContext, module: string): ExportReader {
  if (!session.organization) return "forbidden";
  if (isAdmin(session) || hasModuleAccess(session, module)) return "user";
  if (!canExportReports(session)) return "forbidden";
  return allowedReportOrgIds(session).includes(session.organization.id) ? "service" : "forbidden";
}
