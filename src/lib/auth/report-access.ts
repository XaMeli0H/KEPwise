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
import { isAllScope, scopeOrgIds } from "@/lib/auth/scope";

/** Членство даёт право «Отчёты»: владелец, админ или reports view/edit. Одно правило на активную локацию и на досье. */
export function membershipGrantsReports(m: { is_owner: boolean; module_access: unknown }): boolean {
  const access = (m.module_access ?? null) as Record<string, unknown> | null;
  const level = access?.reports;
  return Boolean(m.is_owner || access?.admin === "edit" || level === "view" || level === "edit");
}

export function canExportReports(session: SessionContext): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  const m = session.membership;
  if (!m) return false;
  return membershipGrantsReports(m);
}

/**
 * Показывать ли вход на экран «Численность персонала» (/reports/headcount) — то же
 * условие, что у гарда экрана: «Кадры» (хватает просмотра) или «Отчёты». Страница
 * «Сотрудники» открывается и по «Автопарку», а такому человеку пункт вёл бы в
 * молчаливый редирект. Наблюдателю провайдера пункт не прячем: экран отвечает
 * плашкой «только в сессии поддержки» (решение 02.10).
 */
export function canOpenHeadcount(session: SessionContext): boolean {
  return hasModuleAccess(session, "hr") || canExportReports(session);
}

/**
 * Граница выгрузок МОДУЛЕЙ (активная локация). Для досье машины, которое читает
 * все локации человека, — reportOrgIdsForUser (report-access-server.ts): там права
 * проверяются в каждой локации, здесь — нет.
 */
export function allowedReportOrgIds(session: SessionContext): string[] {
  if (session.isPlatformAdmin && session.observerMode) {
    return session.supportMode && session.organization ? [session.organization.id] : [];
  }
  if (!session.membership) return [];
  return session.depots.map((d) => d.id);
}

/**
 * Наблюдатель провайдера без открытой сессии поддержки: смотреть экраны может,
 * выносить данные файлом — нет (массовая выгрузка, round 1). Одно правило для
 * выгрузок модулей и для шаблона импорта, который приходит с данными фирмы.
 */
export function isObserverWithoutSupport(session: SessionContext): boolean {
  return Boolean(session.isPlatformAdmin && session.observerMode && !session.supportMode);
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
  if (isObserverWithoutSupport(session)) return "forbidden";
  if (isAdmin(session) || hasModuleAccess(session, module)) return "user";
  if (!canExportReports(session)) return "forbidden";
  return allowedReportOrgIds(session).includes(session.organization.id) ? "service" : "forbidden";
}

/**
 * Организации, из которых выгрузка модуля читает данные («Все локации», 07.10). Обычный
 * режим — активная (её уже проверил chooseExportReader). Общий — депо метки, где у
 * человека есть то же право, по которому выбран читатель: модуль — для клиента
 * человека (RLS), «Отчёты» — для сервисного ключа (он RLS обходит, поэтому граница
 * здесь — единственная). Только из сессии, никогда из запроса.
 */
export function exportOrgIds(session: SessionContext, module: string, reader: "user" | "service"): string[] {
  if (!isAllScope(session)) return session.organization ? [session.organization.id] : [];
  const allowed = new Set(allowedReportOrgIds(session));
  return scopeOrgIds(session, reader === "user" ? module : "reports").filter((id) => allowed.has(id));
}
