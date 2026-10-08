// src/lib/inventory/require-server.ts — общий гард действий «Инвентаря».
//
// Не "use server" и не экспорт из действий: экспорт из файла "use server"
// становится конечной точкой, доступной клиенту, и вернул бы ему сессию.
// Отсюда его берут src/lib/actions/inventory.ts (реестр) и
// src/lib/actions/inventory-counts.ts (пересчёт).
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { lockedRecordCode } from "@/lib/linked/locked";
import {
  canWrite,
  getSessionContext,
  hasOrgContext,
  moduleEditRightIgnoringScope,
  type OrgSessionContext,
  SubscriptionReadOnlyError,
} from "@/lib/auth/session";
import { canEditInventory } from "./org";

/**
 * Правка «Инвентаря» (вход + субъект + право + платёжный барьер). Инвентарь общий на
 * фирму (240), поэтому «Все локации» правку не закрывает — право проверяется без учёта
 * режима, а ветки `allLocPickToEdit` здесь нет (отказ без права — всегда errNoRightsHere). Право на конкретное место проверяет база.
 */
export async function requireInventoryEdit(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditInventory(session)) {
    // Право есть, а подписка в «только чтение» — своя причина, а не «нет прав».
    if (moduleEditRightIgnoringScope(session, "inventory") && !canWrite(session)) throw new SubscriptionReadOnlyError();
    throw new ActionError("errNoRightsHere");
  }
  return session;
}

type DbErr = { message: string; code?: string; details?: string | null };

/**
 * Отказ базы → ActionError с объяснением. Inventursperre (вещь в пересчёте или
 * место назначения в его рамке) несёт название пересчёта в DETAIL — оно встаёт
 * в текст («Идёт пересчёт „Inventur 2026“»).
 */
export function inventoryDbError(error: DbErr): ActionError {
  console.error("[inventory]", error.code ?? "", error.message);
  // Страж «как мяч» (238): у вещи свой текст — «Вещь передана в фирму …».
  const locked = lockedRecordCode(error.message, "inventory_item");
  if (locked) return new ActionError(locked);
  const key = explainDbError(error);
  const title = (error.details ?? "").trim();
  if (key === "invErrItemInCountPlain" && title) return new ActionError(`invErrItemInCount:${title}`);
  if (key === "invErrTargetInCountPlain" && title) return new ActionError(`invErrTargetInCount:${title}`);
  return new ActionError(key);
}
