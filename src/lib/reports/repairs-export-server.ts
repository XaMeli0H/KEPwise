// src/lib/reports/repairs-export-server.ts — чтение ремонтов для выгрузки по праву «Отчёты».
//
// Читает СЕРВИСНЫМ ключом (RLS обойдён), поэтому граница здесь единственная защита:
// каждый запрос несёт явный фильтр по `organization_id in orgIds`, где `orgIds` — локации,
// в которых у человека есть право «Отчёты» (`reportOrgIdsForUser`, тот же охват, что у досье
// машины). Запчасти — по id найденных ремонтов И по тем же организациям; машины и локации —
// по тем же организациям. Запроса без фильтра по организациям здесь нет.
// Любая ошибка чтения — исключение: частичная выгрузка выглядела бы целой.
import { readAll } from "@/lib/supabase/paged";
import { cents, repairTotal } from "@/lib/maintenance/calc";
import { unknownPriceCount } from "@/lib/workshop/repair-stats";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { RepairListItem } from "@/lib/maintenance/query";

type AdminDb = ReturnType<typeof createAdminClient>;

const ID_CHUNK = 150;

type PartRow = { repair_id: string; quantity: number | string; unit_price: number | string; removed_at: string | null; price_known: boolean; line_total: number | string | null };

function chunks<T>(list: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function readRepairsForOrgs(db: AdminDb, orgIds: string[]): Promise<RepairListItem[]> {
  if (orgIds.length === 0) return [];
  const must = <T,>(what: string, r: { data: T[]; error: { message: string } | null }): T[] => {
    if (r.error) throw new Error(`repairs export ${what}: ${r.error.message}`);
    return r.data;
  };
  const [repairs, vehicles, orgs] = await Promise.all([
    readAll<Record<string, unknown>>((from, to) =>
      db
        .from("repairs")
        .select("*")
        .in("organization_id", orgIds)
        .order("occurred_on", { ascending: false })
        .order("recorded_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readAll<{ id: string; plate_number: string; make: string; model: string; year: number | null; organization_id: string }>((from, to) =>
      db
        .from("vehicles")
        .select("id, plate_number, make, model, year, organization_id")
        .in("organization_id", orgIds)
        .order("id")
        .range(from, to),
    ),
    db.from("organizations").select("id, name, location_name").in("id", orgIds),
  ]);
  const list = must("list", repairs);
  const vMap = new Map(must("vehicles", vehicles).map((v) => [v.id, v]));
  if (orgs.error) throw new Error(`repairs export organizations: ${orgs.error.message}`);
  const orgLabel = new Map(
    ((orgs.data ?? []) as { id: string; name: string; location_name: string | null }[]).map((o) => [o.id, o.location_name?.trim() || o.name]),
  );
  const partPages = await Promise.all(
    chunks(list.map((r) => r.id as string)).map((ids) =>
      readAll<PartRow>((from, to) =>
        db
          .from("repair_parts")
          .select("repair_id, quantity, unit_price, removed_at, price_known, line_total")
          .in("organization_id", orgIds)
          .in("repair_id", ids)
          .order("id")
          .range(from, to),
      ).then((r) => must("parts", r)),
    ),
  );
  const byRepair = new Map<string, { quantity: number; unit_price: number; removed_at: string | null; price_known: boolean; line_total: number | null }[]>();
  for (const p of partPages.flat()) {
    const cur = byRepair.get(p.repair_id) ?? [];
    cur.push({ quantity: Number(p.quantity), unit_price: Number(p.unit_price), removed_at: p.removed_at, price_known: p.price_known, line_total: p.line_total == null ? null : Number(p.line_total) });
    byRepair.set(p.repair_id, cur);
  }
  return list.map((r) => {
    const v = vMap.get(r.vehicle_id as string);
    const own = byRepair.get(r.id as string) ?? [];
    const labor = Number(r.labor_cost);
    const total = repairTotal(labor, own);
    return {
      ...(r as unknown as RepairListItem),
      labor_cost: labor,
      plateNumber: v?.plate_number ?? "",
      make: v?.make ?? "",
      model: v?.model ?? "",
      year: v?.year ?? null,
      locationLabel: orgLabel.get(r.organization_id as string) ?? "",
      partsCost: cents(total - labor),
      liveParts: own.filter((p) => !p.removed_at).length,
      total,
      unknownPriceParts: unknownPriceCount(own),
      authorName: "",
    };
  });
}
