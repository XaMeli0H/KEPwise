// Сводка «какие машины сшиты с KEPgeo» для настроек телематики (01.10).
//
// Сервисный ключ после гарда страницы — намеренно, как статус в
// positions-query: точки под RLS видит только право «KEPgeo», а настройки
// открывает право «Телематика». Держатель одной «Телематики» иначе видел бы
// «ни одна машина не на связи» при работающем подключении. Поля узкие: номер,
// сшитая машина, id трекера — без координат.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fleetMatchSummary, type FleetMatchSummary } from "./logic";
import { plateKey } from "./map";

export async function loadFleetMatch(companyId: string): Promise<FleetMatchSummary & { total: number }> {
  const admin = createAdminClient();
  const { data: orgRows } = await admin.rpc("company_org_ids", { p_company: companyId });
  const orgIds = [...new Set([companyId, ...((orgRows ?? []) as string[])])];
  const [{ data: vehicles }, { data: points }] = await Promise.all([
    admin
      .from("vehicles")
      .select("id, plate_number, make, model, is_archived")
      .in("organization_id", orgIds)
      .order("plate_number"),
    admin
      .from("vehicle_positions")
      .select("external_id, plate, vehicle_id")
      .in("organization_id", orgIds),
  ]);
  const summary = fleetMatchSummary(
    (vehicles ?? []).map((v) => ({
      id: v.id as string,
      label: [v.plate_number, `${v.make ?? ""} ${v.model ?? ""}`.trim()].filter(Boolean).join(" · "),
      plateKey: plateKey(v.plate_number as string),
      archived: Boolean(v.is_archived),
    })),
    (points ?? []).map((p) => ({
      externalId: p.external_id as string,
      plate: (p.plate as string) ?? "",
      plateKey: plateKey(p.plate as string),
      vehicleId: (p.vehicle_id as string | null) ?? null,
    })),
  );
  const total = (vehicles ?? []).filter((v) => !v.is_archived).length;
  return { ...summary, total };
}
