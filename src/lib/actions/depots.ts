"use server";

// Депо (127): переключение, создание, переименование.
//
// Депо — организация с родителем; доступ к нему — членство. Переключатель
// принимает только депо из `session.depots` (то есть с членством), поэтому
// cookie не может увести человека в депо, о котором он не должен знать.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isFederalState } from "@/lib/scheduling/holidays";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertCanWrite, canEditModule, getSessionContext, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { recordAuditEvent } from "@/lib/audit/log";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { MOVED_NOTE_KEY, movedCardReturns, type MovedCard } from "@/lib/cards/holder-change";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { explainDbError } from "./explain-error";
import type { SessionContext } from "@/types/database";

const ACTIVE_ORG_COOKIE = "kepwise-active-org";

export async function switchDepot(orgId: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!session.depots.some((d) => d.id === orgId)) throw new ActionError("Forbidden");
  const store = await cookies();
  store.set(ACTIVE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // Год с лишним: через 30 дней тихий возврат в первое депо путал людей.
    maxAge: 60 * 60 * 24 * 400,
  });
  revalidatePath("/", "layout");
  // Права одни на компанию, поэтому домашний раздел тот же, что и в текущем депо.
  redirect(homePath(session));
}

/** Владелец или админ компании — управляет депо и командой всей компании. */
async function requireCompanyAdmin() {
  const session = await getSessionContext();
  if (!session?.organization || !session.company || !isAdmin(session)) throw new ActionError("Forbidden");
  assertCanWrite(session);
  return session;
}

/**
 * Создание, имя и земля локации (B2, прогон 14.09): админ ИЛИ право «Локации:
 * изменять». Функция `create_depot` и триггер строки организации (149)
 * проверяют то же право. Переезд машин и людей между локациями остаётся за
 * админом — карточки открывают его только админу.
 */
async function requireDepotsEdit() {
  const session = await getSessionContext();
  if (!session?.organization || !session.company) throw new ActionError("Forbidden");
  if (!canEditModule(session, "depots")) {
    assertCanWrite(session);
    throw new ActionError("Forbidden");
  }
  return session;
}

export async function createDepot(input: { name: string }): Promise<{ id: string }> {
  const session = await requireDepotsEdit();
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ActionError("depotNameRequired");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_depot", { p_company: session.company!.id, p_name: name });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/", "layout");
  return { id: data as string };
}

export async function renameDepot(input: { id: string; name: string }) {
  const session = await requireDepotsEdit();
  const name = input.name.trim().slice(0, 80);
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot) throw new ActionError("Forbidden");
  // Дочерней без имени не бывает; у основной пустое имя = вернуться к «Основная».
  if (!depot.isHead && !name) throw new ActionError("depotNameRequired");
  const supabase = await createClient();
  // Основная — это строка компании, и её name идёт в акты и письма; имя
  // локации у неё отдельное (location_name, 133). Дочерняя — просто name.
  const { data, error } = depot.isHead
    ? await supabase.from("organizations").update({ location_name: name || null }).eq("id", session.company!.id).select("id")
    : await supabase
        .from("organizations")
        .update({ name })
        .eq("id", input.id)
        .eq("parent_id", session.company!.id)
        .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// Земля локации (148): праздники земли не списываются из отпуска. У основной
// строки это земля компании — запасная для депо без своей.
export async function setDepotFederalState(input: { id: string; state: string | null }) {
  const session = await requireDepotsEdit();
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot) throw new ActionError("Forbidden");
  const state = input.state && isFederalState(input.state) ? input.state : null;
  if (input.state && !state) throw new ActionError("invalid_kind");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ federal_state: state })
    .eq("id", input.id)
    .or(`id.eq.${session.company!.id},parent_id.eq.${session.company!.id}`)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// ── Перемещение между локациями (132) ────────────────────────────────────────
// Владелец или админ компании; обе локации в одной компании — проверяет сама
// функция базы. После переезда открываем карточку уже в новой локации: cookie
// активной локации переключается на целевую.
function moveErrorCode(message: string): string {
  if (message.includes("same_location")) return "errSameLocation";
  if (message.includes("other_company")) return "errOtherCompany";
  if (message.includes("not_found")) return "notFound";
  if (message.includes("forbidden")) return "Forbidden";
  return explainDbError({ message } as { message: string });
}

/**
 * Что изменилось при переезде — ответ функции базы (132). Ключи зависят от
 * сущности: у машины fleet_number/fleet_number_changed/driver_unassigned, у
 * сотрудника code_cleared/vehicles_unassigned/cards_released; новые ключи
 * (fleet_number_before, plan_entries_removed) доедут сюда без правок кода.
 */
export type MoveResult = { from?: string; to?: string } & Record<string, unknown>;

/**
 * Карты, которые числятся за человеком, — до переезда. Функция базы снимает держателя у
 * карт ПОКИНУТЫХ локаций прямым update (`cards_released` в ответе), и после вызова узнать,
 * какие это были карты, уже нельзя: держателя в них нет.
 */
async function heldCards(
  supabase: Awaited<ReturnType<typeof createClient>>,
  employeeId: string,
): Promise<MovedCard[]> {
  const { data, error } = await supabase
    .from("fuel_cards")
    .select("id, organization_id, current_holder_id")
    .eq("current_holder_id", employeeId);
  if (error) {
    // Без списка карт журнал не запишем, но переезд из-за этого не отменяем: расхождение
    // догонит «Пересчитать», а вот несостоявшийся переезд человек чинить не сможет.
    console.error("[depots] held cards read:", error.message);
    return [];
  }
  return (data ?? []) as MovedCard[];
}

/**
 * Снятую карту переезд обязан ЗАПИСАТЬ в журнал передач: держателя заправки резолвер
 * читает только по журналу (151), и без строки `returned` заправки покинутой локации
 * так и остаются за уехавшим — а его имя оттуда уже не читается, и строка выглядит как
 * «водитель —», а не «держатель неизвестен». Следом — пересчёт привязки.
 *
 * Сервисным ключом, как освобождение при увольнении (`personnel/release-server.ts`):
 * переезд делает админ компании, права `fuel` у него может не быть, и его сессией
 * вставка в журнал молча отказала бы — ноль строк без ошибки. Узко: только карты,
 * прочитанные до переезда, только `returned` этому человеку, каждый запрос со своей
 * организацией.
 */
async function journalMovedCards(
  session: SessionContext,
  employeeId: string,
  targetId: string,
  cards: MovedCard[],
): Promise<void> {
  const returns = movedCardReturns(
    cards,
    employeeId,
    targetId,
    todayIn(session.organization!.timezone),
    t(resolveLocale(session.profile?.locale), MOVED_NOTE_KEY),
  );
  if (!returns.length) return;
  const db = createAdminClient();
  const orgs = new Set<string>();
  for (const r of returns) {
    const { error } = await db.from("fuel_card_handovers").insert({
      organization_id: r.orgId,
      card_id: r.cardId,
      ...r.row,
      recorded_by: session.userId,
    });
    if (error) {
      // Журнал append-only: держателя уже снял переезд, вернуть его нельзя (человека в
      // той локации больше нет). Пишем в лог — пробел виден в истории карты.
      console.error("[depots] moved card journal:", r.cardId, error.message);
      continue;
    }
    orgs.add(r.orgId);
  }
  for (const orgId of orgs) {
    await recomputeQuietly(orgId, session.organization!.timezone, "depots", { client: db });
  }
}

async function moveTo(
  rpc: "move_vehicle_to_location" | "move_employee_to_location",
  param: string,
  id: string,
  targetId: string,
): Promise<MoveResult> {
  const session = await requireCompanyAdmin();
  if (!session.depots.some((d) => d.id === targetId)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  // Карты читаем ДО переезда: он снимает держателя у карт покинутых локаций сам.
  const cardsBefore = rpc === "move_employee_to_location" ? await heldCards(supabase, id) : [];
  const { data, error } = await supabase.rpc(rpc, { [param]: id, p_target: targetId });
  if (error) throw new ActionError(moveErrorCode(error.message));
  if (cardsBefore.length) await journalMovedCards(session, id, targetId, cardsBefore);
  const result: MoveResult = data && typeof data === "object" && !Array.isArray(data) ? (data as MoveResult) : {};
  // След в журнале ОБЕИХ локаций: из старой запись «уехала», в новой — «приехала»,
  // с тем, что при этом порвалось (номер парка, водитель, табельный, карты).
  // Владелец и админы компании — члены всех её локаций (127), поэтому RLS
  // audit_log (actor = auth.uid(), член организации) пропускает обе записи.
  const from = typeof result.from === "string" ? result.from : session.organization!.id;
  const entityType = rpc === "move_vehicle_to_location" ? "vehicle" : "employee";
  await Promise.all(
    [...new Set([from, targetId])].map((organizationId) =>
      recordAuditEvent({
        organizationId,
        actorId: session.userId,
        entityType,
        entityId: id,
        action: "moved_location",
        payload: result,
      }),
    ),
  );
  const store = await cookies();
  store.set(ACTIVE_ORG_COOKIE, targetId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 400 });
  // Без redirect: клиент делает router.refresh(), и та же карточка открывается
  // уже в новой локации (cookie переключён). redirect из action внутри
  // try/catch клиента выглядел как «Ошибка».
  revalidatePath("/", "layout");
  return result;
}

export async function moveVehicleToLocation(vehicleId: string, targetId: string): Promise<MoveResult> {
  return moveTo("move_vehicle_to_location", "p_vehicle", vehicleId, targetId);
}

export async function moveEmployeeToLocation(employeeId: string, targetId: string): Promise<MoveResult> {
  return moveTo("move_employee_to_location", "p_employee", employeeId, targetId);
}
