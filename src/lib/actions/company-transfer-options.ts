"use server";

// Что можно выбрать у получателя при передаче вещи инвентаря: его места и его
// позиции по количеству (приход в существующую вместо новой). Читает КЛИЕНТ
// СЕССИИ — RLS отдаёт данные локации только тому, у кого там есть «Инвентарь»;
// слой выше проверяет, что локация вообще входит в список «куда можно передать»
// (`transferTargets`: связка активна, право правки есть в обеих, фирма не в
// «только чтение»). Служебный ключ здесь не нужен и не появляется.
//
// Возврат вещи (финальное ревью 08.10): прежняя карточка оживает в своей организации
// (`target_org` превью), а не в выбранной локации, и если её место в архиве, место
// выбирают там. Эта организация проходит тот же гард: база открыла превью только при
// праве правки членством в ней (`transfer_can_edit`), значит, она — локация связанной
// фирмы с правкой «Инвентаря» и стоит в `transferTargets`. Чужую организацию гард
// по-прежнему не пустит.
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { transferTargets } from "@/lib/actions/company-transfers";
import {
  assertCanWrite,
  canEditModule,
  getSessionContext,
  hasModuleEditRight,
  hasOrgContext,
} from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";

export interface InventoryTransferOptions {
  places: { id: string; name: string }[];
  stockItems: { id: string; name: string; inventoryNumber: string }[];
}

export async function inventoryTransferOptions(targetOrgId: string): Promise<InventoryTransferOptions> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "inventory")) {
    if (hasModuleEditRight(session, "inventory")) assertCanWrite(session);
    throw new ActionError("Forbidden");
  }
  if (typeof targetOrgId !== "string" || !targetOrgId) throw new ActionError("notFound");
  const targets = await transferTargets("inventory_item");
  if (!targets.some((t) => t.orgId === targetOrgId)) throw new ActionError("Forbidden");

  const supabase = await createClient();
  const [places, stock] = await Promise.all([
    readAll<{ id: string; name: string }>((from, to) =>
      supabase
        .from("inventory_places")
        .select("id, name")
        .eq("organization_id", targetOrgId)
        .is("archived_at", null)
        .order("name")
        .order("id")
        .range(from, to),
    ),
    readAll<{ id: string; name: string; inventory_number: string }>((from, to) =>
      supabase
        .from("inventory_items")
        .select("id, name, inventory_number")
        .eq("organization_id", targetOrgId)
        .eq("kind", "stock")
        .eq("status", "active")
        .order("name")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (places.error) throw new ActionError(explainDbError(places.error));
  if (stock.error) throw new ActionError(explainDbError(stock.error));
  return {
    places: places.data,
    stockItems: stock.data.map((r) => ({ id: r.id, name: r.name, inventoryNumber: r.inventory_number })),
  };
}
