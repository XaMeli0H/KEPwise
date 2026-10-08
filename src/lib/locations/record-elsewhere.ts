// src/lib/locations/record-elsewhere.ts — «это в другой твоей локации» (/qa 08.10, U2).
//
// Карточка машины или сотрудника читается в АКТИВНОЙ локации. Строка, открытая
// в новой вкладке из «Все локации», переключает локацию всего браузера, и
// прежняя вкладка со ссылкой на запись другого депо получала голое «не
// найдено». Перед notFound() карточка спрашивает здесь, нет ли записи в другой
// локации человека, и если есть — предлагает перейти туда (`/locations/open`).
//
// Только депо из `session.depots` (свои локации этой компании) и только
// пользовательским клиентом: RLS каждой локации решает сама, видна ли запись.
// Чужие фирмы — НЕ здесь: их проверку «Связанные фирмы» добавят отдельным
// блоком перед notFound(), этот помощник о них не знает.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/types/database";
import type { DepotInfo } from "@/lib/auth/active-org";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Свои локации, кроме активной, — где ещё искать запись. Без I/O. */
export function otherDepots(session: Pick<SessionContext, "organization" | "depots">): DepotInfo[] {
  const active = session.organization?.id;
  return session.depots.filter((d) => d.id !== active);
}

/**
 * Локация человека (не активная), где лежит запись `id` из `table`; null — нет
 * такой, не видна по RLS или локация одна (тогда запроса нет вовсе).
 */
export async function recordInOtherDepot(
  supabase: Pick<SupabaseClient, "from">,
  table: "vehicles" | "employees",
  id: string,
  session: Pick<SessionContext, "organization" | "depots">,
): Promise<DepotInfo | null> {
  const others = otherDepots(session);
  if (others.length === 0 || !UUID.test(id)) return null;
  const { data } = await supabase
    .from(table)
    .select("organization_id")
    .eq("id", id)
    .in(
      "organization_id",
      others.map((d) => d.id),
    )
    .maybeSingle();
  const orgId = (data as { organization_id: string } | null)?.organization_id;
  return others.find((d) => d.id === orgId) ?? null;
}
