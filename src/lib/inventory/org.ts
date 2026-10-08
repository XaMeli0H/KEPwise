// Организация «Инвентаря» и право правки — чистые помощники, их можно звать и из
// серверных компонентов, и из server actions.
//
// Инвентарь общий на фирму (240): все строки лежат на головной организации, а не на
// активной локации. Поэтому и чтение, и запись берут `inventoryOrgId`, а не `organization.id`.
import { companyIdOf } from "@/lib/auth/active-org";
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
