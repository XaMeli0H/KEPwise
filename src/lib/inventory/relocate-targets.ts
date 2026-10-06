// Куда можно перенести вещь «Инвентаря» (спек 2, п. 11): другие локации своей
// компании, где у человека есть правка «Инвентаря». Пустой список — кнопки
// «В другую локацию» нет: одна локация или права там нет. Базу это не
// заменяет — inventory_move_item_to_location сама проверит право в обеих.
import "server-only";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadPlaces } from "./query";

type Membership = { organization_id: string; is_owner: boolean | null; module_access: Record<string, string> | null };

function canEditInventoryIn(m: Membership): boolean {
  if (m.is_owner) return true;
  const access = m.module_access ?? {};
  return access.admin === "edit" || access.inventory === "edit";
}

/** Локации, куда человек может перенести вещь (без текущей). */
export async function relocateTargets(session: OrgSessionContext): Promise<DepotInfo[]> {
  const others = session.depots.filter((d) => d.id !== session.organization.id);
  if (!others.length) return [];
  // Сеанс поддержки: членства нет, права решает база (как у переноса карт).
  if (!session.membership) return session.supportMode ? others : [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", session.userId)
    .eq("is_active", true)
    .in("organization_id", others.map((d) => d.id));
  if (error) {
    console.error("[inventory] relocate targets:", error.message);
    return [];
  }
  const editable = new Set(((data ?? []) as Membership[]).filter(canEditInventoryIn).map((m) => m.organization_id));
  return others.filter((d) => editable.has(d.id));
}

/** Локация переноса с её неархивными местами (места читаются под RLS человека). */
export interface RelocateTarget {
  id: string;
  label: string;
  places: { id: string; name: string }[];
}

export async function relocateTargetsWithPlaces(
  session: OrgSessionContext,
  fallbackLabel: string,
): Promise<RelocateTarget[]> {
  const targets = await relocateTargets(session);
  return Promise.all(
    targets.map(async (d) => {
      const places = await loadPlaces(session, d.id);
      return {
        id: d.id,
        label: depotLabel(d, fallbackLabel),
        places: places.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.name })),
      };
    }),
  );
}
