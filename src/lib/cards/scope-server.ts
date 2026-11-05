// src/lib/cards/scope-server.ts — топливные карты на всю фирму (05.11, спек
// 2026-11-05-cards-company-wide). Карта живёт в своей локации; в «Hauptstandort» реестр
// показывает карты всех депо, а правка, выдача и возврат пишут В ЛОКАЦИЮ КАРТЫ — по
// образцу команды машине депо в KEPgeo (`kepgeo-guard.ts`, 29.10).
//
// Право — по локации записи, не по активной: RLS карт, журнала передач и PIN (116/198) и
// функции 124/189/198 сами проверяют прямое членство в локации карты (`edit_org_ids`).
// Миграция не нужна: в виде фирмы `session.depots` — локации, где у человека есть членство.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, canWrite } from "@/lib/auth/session";
import { isAllScope, isPickScope, scopeGrantsEdit, scopeOrgIds } from "@/lib/auth/scope";
import type { SessionContext } from "@/types/database";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Локации, чьи карты человек видит: в виде фирмы — все депо, где у него право «Топливо»;
 * иначе — активная. Чтения карт берут id ТОЛЬКО отсюда, не из запроса.
 */
export function cardReadOrgIds(session: SessionContext): string[] {
  return scopeOrgIds(session, "fuel");
}

/** Вид фирмы, где из головной пишут в депо (не «только смотреть» по куке). */
export function cardsCompanyWide(session: SessionContext): boolean {
  return isAllScope(session) && !isPickScope(session);
}

/**
 * Может ли человек менять карты локации `orgId`. Активная — как раньше (`canEditModule`:
 * право и подписка). Другая локация вида фирмы — подписка фирмы и «Топливо: изменять»
 * ИМЕННО в ней: право головной тут не в счёт (как у KEPgeo).
 */
export function canEditCardsIn(session: SessionContext, orgId: string): boolean {
  if (!session.organization) return false;
  if (orgId === session.organization.id) return canEditModule(session, "fuel");
  return cardsCompanyWide(session) && canWrite(session) && scopeGrantsEdit(session, orgId, "fuel");
}

/** Может ли человек менять карты хотя бы одной локации — вход в мастер передачи и «Добавить карту». */
export function canEditAnyCards(session: SessionContext): boolean {
  return cardReadOrgIds(session).some((id) => canEditCardsIn(session, id));
}

/** Локации, куда человек может завести новую карту (поле «Локация» формы). */
export function cardWriteOrgIds(session: SessionContext): string[] {
  return cardReadOrgIds(session).filter((id) => canEditCardsIn(session, id));
}

/** Локация карты среди видимых человеку; null — карты нет или она вне вида. */
export async function cardOrgOf(supabase: Db, session: SessionContext, cardId: string): Promise<string | null> {
  const orgIds = cardReadOrgIds(session);
  if (!cardId || orgIds.length === 0) return null;
  const { data, error } = await supabase
    .from("fuel_cards")
    .select("organization_id")
    .eq("id", cardId)
    .in("organization_id", orgIds)
    .maybeSingle();
  if (error) {
    console.error("[cards] card org:", error.message);
    return null;
  }
  return (data?.organization_id as string | undefined) ?? null;
}

/** Локация записи журнала передач (отмена принимает id записи, а не карты). */
export async function handoverOrgOf(supabase: Db, session: SessionContext, handoverId: string): Promise<string | null> {
  const orgIds = cardReadOrgIds(session);
  if (!handoverId || orgIds.length === 0) return null;
  const { data, error } = await supabase
    .from("fuel_card_handovers")
    .select("organization_id")
    .eq("id", handoverId)
    .in("organization_id", orgIds)
    .maybeSingle();
  if (error) {
    console.error("[cards] handover org:", error.message);
    return null;
  }
  return (data?.organization_id as string | undefined) ?? null;
}

/** Локация сотрудника среди видимых человеку (мастер выдачи: водитель из другого депо). */
export async function employeeOrgOf(supabase: Db, session: SessionContext, employeeId: string): Promise<string | null> {
  const orgIds = cardReadOrgIds(session);
  if (!employeeId || orgIds.length === 0) return null;
  const { data, error } = await supabase
    .from("employees")
    .select("organization_id")
    .eq("id", employeeId)
    .in("organization_id", orgIds)
    .is("archived_at", null)
    .maybeSingle();
  if (error) {
    console.error("[cards] employee org:", error.message);
    return null;
  }
  return (data?.organization_id as string | undefined) ?? null;
}
