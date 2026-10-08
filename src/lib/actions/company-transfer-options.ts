"use server";

// Что можно выбрать у получателя при передаче вещи инвентаря: его места и его
// позиции по количеству (приход в существующую вместо новой). Читает КЛИЕНТ
// СЕССИИ; слой выше проверяет, что фирма вообще входит в список «куда можно передать»
// (`transferTargets`: связка активна, право правки есть в обеих, фирма не в
// «только чтение»).
//
// Инвентарь общий на фирму (240, 243): получатель — ФИРМА, её `orgId` в списке — головная,
// там лежат все места и вещи. Места — только те, куда база пустит вещь
// (`inventory_transfer_can_edit`, 243): место-локация и комнаты локаций, где человек
// СОСТОИТ с правкой «Инвентаря», и общие места фирмы (правка хоть в одной её
// организации — она есть, раз фирма в `transferTargets`). Иначе человек выбрал бы
// комнату чужой локации и получил отказ `place_no_right`. Подписи — полные, по дереву
// мест фирмы: «Beta Süd · Lager», у фирмы с одной локацией — просто «Lager»; подписи
// локаций — служебным ключом (`locationLabelsForHead`: член одной локации не видит
// соседних, а от их числа зависит, показывать ли уровень локации).
//
// Возврат вещи: прежняя карточка — на той же головной (`target_org` превью), и место,
// если прежнее в архиве или человеку не правится, выбирают из этого же списка.
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { transferTargets } from "@/lib/actions/company-transfers";
import { locationLabelsForHead } from "@/lib/inventory/locations-server";
import { buildPlaceTree, type PlaceNode, type PlaceRow } from "@/lib/inventory/place-tree";
import { requireInventoryEdit } from "@/lib/inventory/require-server";
import { membershipCanEdit } from "@/lib/linked/logic";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";

export interface InventoryTransferOptions {
  /** Места получателя, куда человек может положить вещь; `name` — полная подпись. */
  places: { id: string; name: string }[];
  stockItems: { id: string; name: string; inventoryNumber: string }[];
}

/** Дерево — списком в порядке экрана: место-локация, её комнаты, затем общие места. */
function flatten(nodes: PlaceNode[]): { id: string; name: string }[] {
  return nodes.flatMap((n) => [{ id: n.id, name: n.fullLabel }, ...flatten(n.children)]);
}

export async function inventoryTransferOptions(targetOrgId: string): Promise<InventoryTransferOptions> {
  const session = await requireInventoryEdit();
  if (typeof targetOrgId !== "string" || !targetOrgId) throw new ActionError("notFound");
  const targets = await transferTargets("inventory_item");
  if (!targets.some((t) => t.orgId === targetOrgId)) throw new ActionError("Forbidden");

  const supabase = await createClient();
  const [places, stock, members, locations] = await Promise.all([
    readAll<PlaceRow>((from, to) =>
      supabase
        .from("inventory_places")
        .select("id, kind, name, note, archived_at, location_org_id, parent_place_id")
        .eq("organization_id", targetOrgId)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
    readAll<{ id: string; name: string; inventory_number: string; place_id: string }>((from, to) =>
      supabase
        .from("inventory_items")
        .select("id, name, inventory_number, place_id")
        .eq("organization_id", targetOrgId)
        .eq("kind", "stock")
        .eq("status", "active")
        .order("name")
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("organization_members")
      .select("organization_id, is_owner, module_access")
      .eq("user_id", session.userId)
      .eq("is_active", true),
    locationLabelsForHead(targetOrgId).catch((e: unknown) => {
      console.error("[company-transfer-options] location labels:", e instanceof Error ? e.message : e);
      throw new ActionError("errSaveFailed");
    }),
  ]);
  if (places.error) throw new ActionError(explainDbError(places.error));
  if (stock.error) throw new ActionError(explainDbError(stock.error));
  if (members.error) throw new ActionError(explainDbError(members.error));

  // Локации, где человек правит «Инвентарь» членством (без сеанса поддержки — как база).
  const editLocations = new Set(
    ((members.data ?? []) as { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> }[])
      .filter((m) => membershipCanEdit(m, "inventory"))
      .map((m) => m.organization_id),
  );
  const editable = places.data.filter((p) =>
    p.kind === "shared" ? true : p.location_org_id !== null && editLocations.has(p.location_org_id),
  );
  const editableIds = new Set(editable.map((p) => p.id));
  const tree = buildPlaceTree(editable, locations);

  return {
    places: flatten(tree.roots),
    stockItems: stock.data
      .filter((r) => editableIds.has(r.place_id))
      .map((r) => ({ id: r.id, name: r.name, inventoryNumber: r.inventory_number })),
  };
}
