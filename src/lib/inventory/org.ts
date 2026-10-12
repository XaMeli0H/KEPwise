// Организация «Инвентаря» и право правки — чистые помощники, их можно звать и из
// серверных компонентов, и из server actions.
//
// Инвентарь общий на фирму (240): все строки лежат на головной организации, а не на
// активной локации. Поэтому и чтение, и запись берут `inventoryOrgId`, а не `organization.id`.
import { companyIdOf } from "@/lib/auth/active-org";
import { pickHref, isPickScope } from "@/lib/auth/scope";
import { canWrite, moduleEditRightIgnoringScope, type OrgSessionContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

/** Головная организация сессии: реестр, места и профили наклеек общие на фирму. */
export function inventoryOrgId(session: OrgSessionContext): string {
  return session.company?.id ?? companyIdOf(session.organization);
}

/**
 * Можно ли править «Инвентарь»: право «изменять» (без учёта «Все локации» — инвентарь
 * общий, выбирать локацию для правки не нужно) и подписка не в «только чтение».
 */
export function canEditInventory(session: SessionContext): boolean {
  return moduleEditRightIgnoringScope(session, "inventory") && canWrite(session);
}

/**
 * Права правки для экрана «Инвентаря»: `canEdit` — показывать действия; `readOnly` —
 * право правки есть, но подписка только для чтения (экран объясняет оплатой, а не
 * правами). Без учёта «Все локации»: `canEditModule`/`hasModuleEditRight` там отвечают
 * «нет», и общий на фирму инвентарь показывал бы ложное «нет прав».
 */
export function inventoryEditView(session: SessionContext): { canEdit: boolean; readOnly: boolean } {
  return {
    canEdit: canEditInventory(session),
    readOnly: moduleEditRightIgnoringScope(session, "inventory") && !canWrite(session),
  };
}

/**
 * Куда ведёт «Загрузить из Excel». Импорт привязан к активной локации (`importAll`
 * в «Все локации» отказывает: импорт пишет и в другие разделы), поэтому в общем виде
 * вместо действия — подсказка `invImportFromLocation` и путь к выбору локации с
 * возвратом в импорт.
 */
export function inventoryImportEntry(session: SessionContext): {
  href: string;
  hintKey: "invImportFromLocation" | null;
} {
  return isPickScope(session)
    ? { href: pickHref("/import"), hintKey: "invImportFromLocation" }
    : { href: "/import", hintKey: null };
}
