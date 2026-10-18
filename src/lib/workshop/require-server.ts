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
import { createClient } from "@/lib/supabase/server";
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

/**
 * Право «Мастерская» на фирму решают те же хелперы, что и RLS: `maintenance` в ЛЮБОЙ
 * организации фирмы открывает всю мастерскую фирмы (143). Членство активной локации — лишь
 * быстрый путь: мастер, чьё право выдано в депо Nord, под головной или Süd иначе получал бы
 * отказ там, где база его пускает. Ошибка хелпера — это ошибка, а не «нет права».
 */
async function companyHasMaintenance(session: OrgSessionContext, fn: "module_company_ids" | "edit_company_ids") {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, { p_module: "maintenance" });
  if (error) throw workshopDbError(error);
  const companyId = workshopCompanyId(session);
  return ((data ?? []) as unknown[]).some((x) => x === companyId);
}

/**
 * Быстрый путь права на правку — по членству активной локации. Платформенный аккаунт в
 * СВОЕЙ фирме (не наблюдатель) решается членством, как обычный человек: база пускает его
 * только по членству или по сессии поддержки (`edit_org_ids`, 197). До 18.10 здесь стоял
 * `moduleEditRightIgnoringScope`, который платформе без наблюдения отвечает «да» всегда, —
 * и такой аккаунт без `maintenance: edit` видел формы мастерской, а база и хранилище
 * отказывали на сохранении (решения вида фирмы, мелочь 4).
 */
function fastEdit(session: OrgSessionContext, module: "maintenance" | "fleet"): boolean {
  if (session.isPlatformAdmin && !session.observerMode) {
    const m = session.membership;
    return Boolean(m && (m.is_owner || m.module_access?.admin === "edit" || m.module_access?.[module] === "edit"));
  }
  return moduleEditRightIgnoringScope(session, module);
}

/** Наблюдатель провайдера: его право решает только сессия поддержки, хелпер фирмы не спрашиваем. */
function platformObserver(session: OrgSessionContext): boolean {
  return session.isPlatformAdmin && session.observerMode;
}

/** Просмотр мастерской: вход + субъект + право на модуль `maintenance` в фирме. */
export async function requireWorkshopAccess(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (hasModuleAccess(session, "maintenance")) return session;
  if (!(await companyHasMaintenance(session, "module_company_ids"))) throw new ActionError("forbidden");
  return session;
}

/**
 * Правка (вход + субъект + право + платёжный барьер). Право без учёта «Все локации» —
 * мастерская общая, выбирать локацию для правки не нужно. Право есть, а подписка в «только
 * чтение» — своя причина, а не «нет прав». `alsoFleet` — исключение спека § 4.5 (завести
 * ремонт, удалить свой пустой): достаточно `fleet: edit` в активной локации; право на
 * машину в её организации перепроверяет функция базы.
 */
async function requireEdit(alsoFleet: boolean): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const fast = fastEdit(session, "maintenance") || (alsoFleet && fastEdit(session, "fleet"));
  // Наблюдатель провайдера до хелперов не доходит: его решает moduleEditRightIgnoringScope
  // (сессия поддержки). Платформенный аккаунт в своей фирме — как все: членство или хелпер.
  if (!fast && (platformObserver(session) || !(await companyHasMaintenance(session, "edit_company_ids")))) {
    throw new ActionError("forbidden");
  }
  if (!canWrite(session)) throw new SubscriptionReadOnlyError();
  return session;
}

/**
 * Права для СТРАНИЦ мастерской: те же правила, что у `requireWorkshopAccess` /
 * `requireWorkshopEdit`, но без исключения на «нет права» — страница сама решает, куда
 * вести. Право «Мастерская» в любой организации фирмы открывает всю мастерскую фирмы и
 * правка в «Все локации» не закрыта; `edit` дополнительно требует `canWrite`
 * (read_only / blocked → false). Ошибка хелпера по-прежнему исключение, не «нет права».
 */
export async function workshopPageRights(
  session: OrgSessionContext,
): Promise<{ companyId: string; view: boolean; edit: boolean }> {
  const companyId = workshopCompanyId(session);
  const viewFast = hasModuleAccess(session, "maintenance");
  const editFast = fastEdit(session, "maintenance");
  // Оба хелпера нужны — одной волной, не ступенями (перф 16.10): мастер с правом в другом
  // депо платил два похода в базу подряд на каждой странице мастерской. Ответ правки при
  // отказе в просмотре не читается — как и раньше, его ошибка ничего не решает.
  const editAsk = !editFast && !platformObserver(session) ? companyHasMaintenance(session, "edit_company_ids") : null;
  editAsk?.catch(() => {});
  const view = viewFast || (await companyHasMaintenance(session, "module_company_ids"));
  if (!view) return { companyId, view: false, edit: false };
  const edit = editFast || (editAsk !== null && (await editAsk));
  return { companyId, view: true, edit: edit && canWrite(session) };
}

/**
 * Право изменять мастерскую БЕЗ платёжного барьера — только для уборки своей несохранённой
 * загрузки: подписку могли перевести в «только чтение» между загрузкой и записью, и убрать
 * объект, не закреплённый ни за одной строкой, надо и тогда (тот же принцип, что в `uploads.ts`).
 */
export async function hasWorkshopEditRight(session: OrgSessionContext): Promise<boolean> {
  if (fastEdit(session, "maintenance")) return true;
  return !platformObserver(session) && (await companyHasMaintenance(session, "edit_company_ids"));
}

/** Правка склада, оборудования и ведение ремонта: право «Мастерская» (maintenance: edit) в фирме. */
export function requireWorkshopEdit(): Promise<OrgSessionContext> {
  return requireEdit(false);
}

/**
 * Завести ремонт или удалить свой пустой новый: мастерская ИЛИ автопарк (спек § 4.5 —
 * единственное исключение из «мастерская = право maintenance»). Что именно разрешено
 * этому человеку, решает функция базы по машине и автору.
 */
export function requireRepairEntry(): Promise<OrgSessionContext> {
  return requireEdit(true);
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
  "repair_invalid_payload",
  "repair_not_empty",
  "repair_not_author",
  "repair_cross_company",
  "repair_part_removed",
  "repair_price_already_known",
  "repair_recorded_no_step_back",
  "repair_has_stock_history",
  "repair_done_closed",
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
