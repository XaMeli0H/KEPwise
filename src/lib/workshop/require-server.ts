// src/lib/workshop/require-server.ts — общий гард действий Веркштата (мастерской).
//
// Не "use server" и не экспорт из действий: экспорт из файла "use server" становится
// конечной точкой, доступной клиенту, и вернул бы ему сессию. Отсюда его берут
// src/lib/actions/repairs.ts (ремонты) и src/lib/actions/workshop.ts (склад, оборудование).
//
// Мастерская общая на фирму (246/247): право «Мастерская» в любой организации фирмы
// даёт всю мастерскую, а «Все локации» правку не закрывает — как в «Инвентаре».
// Право по конкретной машине и позиции проверяет база (функции repair_*, RLS).
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { companyIdOf } from "@/lib/auth/active-org";
import {
  canWrite,
  getSessionContext,
  hasModuleAccess,
  hasOrgContext,
  moduleEditRightIgnoringScope,
  type OrgSessionContext,
  SubscriptionReadOnlyError,
} from "@/lib/auth/session";

/** Головная организация сессии: склад, оборудование и ремонты лежат на ней (company_id). */
export function workshopCompanyId(session: OrgSessionContext): string {
  return session.company?.id ?? companyIdOf(session.organization);
}

/** Просмотр мастерской: вход + субъект + право на модуль `maintenance`. */
export async function requireWorkshopAccess(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "maintenance")) throw new ActionError("forbidden");
  return session;
}

/**
 * Правка по любому из модулей (вход + субъект + право + платёжный барьер). Право без
 * учёта «Все локации» — мастерская общая, выбирать локацию для правки не нужно. Право
 * есть, а подписка в «только чтение» — своя причина, а не «нет прав».
 */
async function requireEditAny(modules: string[]): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!modules.some((m) => moduleEditRightIgnoringScope(session, m))) throw new ActionError("forbidden");
  if (!canWrite(session)) throw new SubscriptionReadOnlyError();
  return session;
}

/** Правка склада, оборудования и ведение ремонта: право «Мастерская» (maintenance: edit). */
export function requireWorkshopEdit(): Promise<OrgSessionContext> {
  return requireEditAny(["maintenance"]);
}

/**
 * Завести ремонт или удалить свой пустой новый: мастерская ИЛИ автопарк (спек § 4.5 —
 * единственное исключение из «мастерская = право maintenance»). Что именно разрешено
 * этому человеку, решает функция базы по машине и автору.
 */
export function requireRepairEntry(): Promise<OrgSessionContext> {
  return requireEditAny(["maintenance", "fleet"]);
}

type DbErr = { message: string; code?: string; details?: string | null };

/**
 * Коды, которые поднимают функции ремонтов (248). Доезжают до клиента как есть —
 * `ACTION_ERROR_ALIASES` переводит каждый в ключ словаря.
 */
export const REPAIR_DB_CODES = [
  "repair_no_access",
  "repair_vehicle_archived",
  "repair_odometer_below_current",
  "repair_wrong_stage",
  "repair_reason_required",
  "repair_not_empty",
  "repair_not_author",
  "repair_cross_company",
  "repair_part_removed",
  "repair_price_already_known",
  "repair_recorded_no_step_back",
  "repair_has_stock_history",
  "repair_vehicle_org_mismatch",
  "workshop_part_other_company",
  "workshop_part_item_mismatch",
  "workshop_head_only",
] as const;

const REPAIR_CODE_SET: ReadonlySet<string> = new Set(REPAIR_DB_CODES);

/**
 * Отказ базы → ActionError. Код ремонта (`raise exception 'repair_…'`) остаётся кодом;
 * остальное — объяснение через `explainDbError`, сырой текст Postgres наружу не идёт.
 */
export function workshopDbError(error: DbErr): ActionError {
  console.error("[workshop]", error.code ?? "", error.message);
  const message = (error.message ?? "").trim();
  if (REPAIR_CODE_SET.has(message)) return new ActionError(message);
  return new ActionError(explainDbError(error));
}
