// src/lib/auth/scope.ts — метка «Все локации» (07.10).
//
// Обычный режим — одна активная локация. Общий режим — только чтение сразу по
// всем депо человека в компании; включается кукой `kepwise-scope=all`. Кука —
// лишь просьба: её принимают, только если человек вправе так смотреть прямо
// сейчас (не наблюдатель, есть активная организация, депо больше одного и хотя
// бы в одном право на автопарк или кадры). Иначе — обычный режим.
//
// Модуль в общем режиме открывается не всем депо разом, а тем, где у человека
// есть на него право (то же правило, что hasModuleAccess). Депо, выпавшие из
// отбора, называет scopeGaps — экран говорит о них, а не молчит.
//
// Без I/O: те же правила нужны сессии, прокси и тестам.

import type { ScopeAccess, SessionContext, SessionScope } from "@/types/database";
import type { DepotInfo } from "./active-org";

export const SCOPE_COOKIE = "kepwise-scope";

/** Модули, ради которых общий режим вообще имеет смысл. */
const ENTRY_MODULES = ["fleet", "hr"] as const;

/** Право на модуль в одном депо — как hasModuleAccess: владелец, admin=edit, view|edit. */
function grants(a: ScopeAccess | undefined, module: string): boolean {
  if (!a) return false;
  if (a.is_owner || a.module_access?.admin === "edit") return true;
  const level = a.module_access?.[module];
  return level === "view" || level === "edit";
}

export function resolveScope(i: {
  cookie: string | null | undefined;
  depots: DepotInfo[];
  observerMode: boolean;
  activeOrgId: string | null;
  memberships: { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null }[];
}): SessionScope {
  const orgIds = i.depots.map((d) => d.id);
  const ids = new Set(orgIds);
  const access: Record<string, ScopeAccess> = {};
  for (const m of i.memberships) {
    if (ids.has(m.organization_id)) {
      access[m.organization_id] = { is_owner: m.is_owner, module_access: m.module_access ?? null };
    }
  }
  const eligible =
    !i.observerMode &&
    Boolean(i.activeOrgId) &&
    orgIds.length > 1 &&
    orgIds.some((id) => ENTRY_MODULES.some((mod) => grants(access[id], mod)));
  if (!eligible || i.cookie !== "all") return { all: false, eligible };
  return { all: true, eligible: true, orgIds, access };
}

/**
 * Организации, из которых экран модуля читает данные. Обычный режим — активная
 * организация; общий — депо метки, где у человека есть право на модуль. Чтения
 * сервисным ключом в общем режиме берут id ТОЛЬКО отсюда, не из запроса.
 */
export function scopeOrgIds(session: SessionContext, module: string): string[] {
  const scope = session.scope;
  // `?.`: тесты собирают частичные сессии без scope — это обычный режим, не TypeError.
  if (!scope?.all) return session.organization ? [session.organization.id] : [];
  return scope.orgIds.filter((id) => grants(scope.access[id], module));
}

/** Депо метки, выпавшие из отбора по модулю (нет права) — чтобы экран о них сказал. */
export function scopeGaps(session: SessionContext, module: string): DepotInfo[] {
  const scope = session.scope;
  // `?.`: сессия без scope (частичная из тестов) — обычный режим.
  if (!scope?.all) return [];
  const kept = new Set(scopeOrgIds(session, module));
  const inScope = new Set(scope.orgIds);
  return session.depots.filter((d) => inScope.has(d.id) && !kept.has(d.id));
}

export function isAllScope(session: SessionContext): boolean {
  // `?.`: многие тесты строят частичные сессии без scope — это обычный режим, не TypeError.
  return session.scope?.all === true;
}
