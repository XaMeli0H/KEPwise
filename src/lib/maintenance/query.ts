// src/lib/maintenance/query.ts
// Server-side reads for the maintenance module. RLS scopes to the org.
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import type { Repair, RepairPart } from "@/types/database";
import type { DateRange } from "@/lib/period";
import { repairTotal } from "./calc";

export type RepairListItem = Repair & {
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  partsCost: number;
  total: number;
  authorName: string;
};

export type VehicleOption = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  /** Год выпуска: по нему подбирается пункт регламента своего рестайлинга (143). */
  year: number | null;
  warranty_expires_at: string | null;
  warranty_dealer_name: string | null;
};

/** Сколько id ремонтов кладём в один `in(...)`: длинный список упирается в длину URL. */
const REPAIR_ID_CHUNK = 150;

export async function getRepairs(
  orgId: string,
  range?: DateRange | null,
  db?: ReportDb,
  /** Только одна машина: карточка авто не должна читать ремонты всей фирмы (M3/M9, 27.09). */
  vehicleId?: string,
): Promise<RepairListItem[]> {
  const supabase = db ?? (await createClient());
  const { data: repairs } = await readAll((from, to) => {
    let query = supabase
      .from("repairs")
      .select("*")
      .eq("organization_id", orgId)
      .order("occurred_on", { ascending: false })
      .order("id")
      .range(from, to);
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    if (range) query = query.gte("occurred_on", range.from).lte("occurred_on", range.to);
    return query;
  });
  const repairIds = ((repairs ?? []) as { id: string }[]).map((r) => r.id);
  const chunks: string[][] = [];
  for (let i = 0; i < repairIds.length; i += REPAIR_ID_CHUNK) chunks.push(repairIds.slice(i, i + REPAIR_ID_CHUNK));
  // Запчасти и машины — растущие таблицы: страницами, иначе за тысячей строк сумма
  // запчастей и номер машины молча пропадали бы из списка ремонтов.
  const [parts, { data: vehicles }] = await Promise.all([
    vehicleId
      ? Promise.all(
          chunks.map((ids) =>
            readAll((from, to) =>
              supabase
                .from("repair_parts")
                .select("repair_id, cost")
                .eq("organization_id", orgId)
                .in("repair_id", ids)
                .order("id")
                .range(from, to),
            ).then((r) => (r.data ?? []) as { repair_id: string; cost: number }[]),
          ),
        ).then((all) => all.flat())
      : readAll((from, to) =>
          supabase
            .from("repair_parts")
            .select("repair_id, cost")
            .eq("organization_id", orgId)
            .order("id")
            .range(from, to),
        ).then((r) => (r.data ?? []) as { repair_id: string; cost: number }[]),
    readAll((from, to) => {
      let q = supabase
        .from("vehicles")
        .select("id, fleet_number, plate_number, make, model, year")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to);
      if (vehicleId) q = q.eq("id", vehicleId);
      return q;
    }),
  ]);

  const vMap = new Map((vehicles ?? []).map((v) => [v.id, v]));
  const partsByRepair = new Map<string, number>();
  for (const p of parts ?? []) {
    partsByRepair.set(p.repair_id, (partsByRepair.get(p.repair_id) ?? 0) + Number(p.cost));
  }
  const authors = await authorNames(supabase, (repairs ?? []).map((r) => r.recorded_by));

  return ((repairs ?? []) as Repair[]).map((r) => {
    const v = vMap.get(r.vehicle_id);
    const partsCost = partsByRepair.get(r.id) ?? 0;
    return {
      ...r,
      labor_cost: Number(r.labor_cost),
      fleetNumber: v?.fleet_number ?? "—",
      plateNumber: v?.plate_number ?? "",
      make: v?.make ?? "",
      model: v?.model ?? "",
      partsCost,
      total: repairTotal(Number(r.labor_cost), [{ cost: partsCost }]),
      authorName: authors.get(r.recorded_by) ?? "",
    };
  });
}

export async function getRepair(orgId: string, id: string) {
  const supabase = await createClient();
  const { data: repair } = await supabase
    .from("repairs")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!repair) return null;
  const { data: parts } = await supabase
    .from("repair_parts")
    .select("*")
    .eq("repair_id", id)
    .order("created_at", { ascending: true });
  // Марка, модель и год — чтобы форма правки предложила пункт регламента своей
  // модели (143): без них селекта не было, и ремонту с «машина сломалась» пункт
  // не привязать никогда.
  const [{ data: vehicleRow }, { data: serviceItem }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model, year")
      .eq("id", repair.vehicle_id)
      .maybeSingle(),
    repair.service_item_id
      ? supabase
          .from("service_plan_items")
          .select("id, title, archived_at")
          .eq("id", repair.service_item_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  // Гарантия дилера — документ типа warranty (123), не поле машины.
  const vehicle = vehicleRow ? { ...vehicleRow, ...(await warrantyByVehicle(supabase, [vehicleRow.id])).get(vehicleRow.id) } : null;
  const partList = (parts ?? []) as RepairPart[];
  const authors = await authorNames(supabase, [repair.recorded_by]);
  return {
    repair: {
      ...repair,
      labor_cost: Number(repair.labor_cost),
      authorName: authors.get(repair.recorded_by) ?? "",
    } as Repair & { authorName: string },
    parts: partList.map((p) => ({ ...p, cost: Number(p.cost) })),
    vehicle,
    /** Пункт регламента ремонта (может быть в архиве); null — не привязан или не виден. */
    serviceItem: (serviceItem as { id: string; title: string; archived_at: string | null } | null) ?? null,
    total: repairTotal(
      Number(repair.labor_cost),
      partList.map((p) => ({ cost: Number(p.cost) })),
    ),
  };
}

/**
 * Гарантия дилера по машинам из документов типа `warranty` (123): самая
 * поздняя дата и её дилер. Пустая карта — гарантии нет.
 */
async function warrantyByVehicle(
  supabase: Awaited<ReturnType<typeof createClient>>,
  vehicleIds: string[],
): Promise<Map<string, { warranty_expires_at: string | null; warranty_dealer_name: string | null }>> {
  const map = new Map<string, { warranty_expires_at: string | null; warranty_dealer_name: string | null }>();
  if (!vehicleIds.length) return map;
  const { data } = await supabase
    .from("vehicle_documents")
    .select("vehicle_id, provider, expires_on")
    .eq("doc_type", "warranty")
    .in("vehicle_id", vehicleIds)
    .order("expires_on", { ascending: false, nullsFirst: false })
    .limit(1000);
  for (const d of data ?? []) {
    const id = d.vehicle_id as string;
    if (map.has(id)) continue;
    map.set(id, {
      warranty_expires_at: (d.expires_on as string | null) ?? null,
      warranty_dealer_name: (d.provider as string | null) ?? null,
    });
  }
  return map;
}

export async function getMaintenanceVehicles(orgId: string): Promise<VehicleOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, year")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");
  const rows = (data ?? []) as Omit<VehicleOption, "warranty_expires_at" | "warranty_dealer_name">[];
  const warranty = await warrantyByVehicle(supabase, rows.map((v) => v.id));
  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  return rows
    .map((v) => ({ ...v, ...(warranty.get(v.id) ?? { warranty_expires_at: null, warranty_dealer_name: null }) }))
    .sort((a, b) => compareFleetNumbers(a.fleet_number, b.fleet_number));
}

export async function getMaintenanceReport(orgId: string) {
  return getRepairs(orgId);
}

export type VehicleRepairSummary = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  count: number;
  openCount: number;
  total: number;
  lastOccurredOn: string | null;
};

/** Сводка по каждой активной машине для главной /maintenance (как список топлива). */
export async function getRepairOverview(orgId: string): Promise<VehicleRepairSummary[]> {
  const [vehicles, repairs] = await Promise.all([
    getMaintenanceVehicles(orgId),
    getRepairs(orgId),
  ]);
  const byVehicle = new Map<string, RepairListItem[]>();
  for (const r of repairs) {
    const list = byVehicle.get(r.vehicle_id) ?? [];
    list.push(r);
    byVehicle.set(r.vehicle_id, list);
  }
  return vehicles.map((v) => {
    const list = byVehicle.get(v.id) ?? []; // уже отсортированы по дате (desc)
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      count: list.length,
      openCount: list.filter((r) => r.status === "open").length,
      total: list.reduce((s, r) => s + r.total, 0),
      lastOccurredOn: list[0]?.occurred_on ?? null,
    };
  });
}

/** Ремонты одной машины (+ её данные) — для страницы машины с вкладками. */
export async function getVehicleRepairs(
  orgId: string,
  vehicleId: string,
  range?: DateRange | null,
) {
  const supabase = await createClient();
  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, year")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return null;
  const rows = await getRepairs(orgId, range, undefined, vehicleId);
  return { vehicle, rows };
}
