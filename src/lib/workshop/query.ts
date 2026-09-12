// I/O-слой мастерской: чтение склада и оборудования одним заходом на страницу.
// Объёмы пилота малы (20–30 позиций) — остатки считаем в памяти из журнала.
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { nextCheckDate, stockBalance } from "./logic";
import type {
  CompatibleModel,
  WorkshopEquipment,
  WorkshopEquipmentCheck,
  WorkshopItem,
  WorkshopMovement,
} from "@/types/database";

export type StockItemRow = WorkshopItem & {
  balance: number;
  /** Последняя закупочная цена (из прихода) — для оценки стоимости остатка. */
  lastUnitPrice: number | null;
};

export type VehicleOption = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
};

/** Уникальные модели действующего парка — источник галочек совместимости. */
export function distinctModels(
  vehicles: { make: string; model: string }[],
): CompatibleModel[] {
  const seen = new Map<string, CompatibleModel>();
  for (const v of vehicles) {
    const make = v.make.trim();
    const model = v.model.trim();
    if (!make || !model) continue;
    seen.set(`${make.toLowerCase()}|${model.toLowerCase()}`, { make, model });
  }
  return [...seen.values()].sort((a, b) =>
    `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`),
  );
}

export async function getStockOverview(orgId: string): Promise<{
  items: StockItemRow[];
  archivedItems: StockItemRow[];
  models: CompatibleModel[];
  vehicles: VehicleOption[];
}> {
  const supabase = await createClient();
  const [{ data: items }, { data: movements }, { data: vehicles }] = await Promise.all([
    supabase
      .from("workshop_items")
      .select("*")
      .eq("organization_id", orgId)
      .order("name"),
    supabase
      .from("workshop_movements")
      .select("item_id, kind, quantity, unit_price, occurred_on")
      .eq("organization_id", orgId)
      .order("occurred_on", { ascending: false }),
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
  ]);
  const byItem = new Map<string, { kind: "in" | "out"; quantity: number }[]>();
  const lastPrice = new Map<string, number>();
  for (const m of movements ?? []) {
    const list = byItem.get(m.item_id) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity) });
    byItem.set(m.item_id, list);
    // движения отсортированы по дате desc — первая встреченная цена прихода = последняя
    if (m.kind === "in" && m.unit_price != null && !lastPrice.has(m.item_id)) {
      lastPrice.set(m.item_id, Number(m.unit_price));
    }
  }
  const rows = ((items ?? []) as WorkshopItem[]).map((it) => ({
    ...it,
    min_quantity: Number(it.min_quantity),
    balance: stockBalance(byItem.get(it.id) ?? []),
    lastUnitPrice: lastPrice.get(it.id) ?? null,
  }));
  const sortedVehicles = ((vehicles ?? []) as VehicleOption[]).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
  return {
    items: rows.filter((r) => !r.archived_at),
    archivedItems: rows.filter((r) => r.archived_at),
    models: distinctModels(sortedVehicles),
    vehicles: sortedVehicles,
  };
}

export type MovementRow = WorkshopMovement & {
  authorName: string;
  vehicleLabel: string | null;
};

export async function getStockItem(
  orgId: string,
  itemId: string,
): Promise<{
  item: WorkshopItem;
  balance: number;
  movements: MovementRow[];
  models: CompatibleModel[];
  vehicles: VehicleOption[];
} | null> {
  const supabase = await createClient();
  const [{ data: item }, { data: movements }, { data: vehicles }] = await Promise.all([
    supabase
      .from("workshop_items")
      .select("*")
      .eq("organization_id", orgId)
      .eq("id", itemId)
      .maybeSingle(),
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("*")
        .eq("organization_id", orgId)
        .eq("item_id", itemId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to),
    ),
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
  ]);
  if (!item) return null;
  const list = (movements ?? []) as WorkshopMovement[];
  const authors = await authorNames(supabase, list.map((m) => m.recorded_by));
  const vehicleById = new Map((vehicles ?? []).map((v) => [v.id, v as VehicleOption]));
  const sortedVehicles = ((vehicles ?? []) as VehicleOption[]).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
  return {
    item: item as WorkshopItem,
    balance: stockBalance(list.map((m) => ({ kind: m.kind, quantity: Number(m.quantity) }))),
    movements: list.map((m) => {
      const v = m.vehicle_id ? vehicleById.get(m.vehicle_id) : null;
      return {
        ...m,
        quantity: Number(m.quantity),
        unit_price: m.unit_price == null ? null : Number(m.unit_price),
        authorName: authors.get(m.recorded_by) ?? "",
        vehicleLabel: v ? `${v.plate_number}` : null,
      };
    }),
    models: distinctModels(sortedVehicles),
    vehicles: sortedVehicles,
  };
}

export type EquipmentRow = WorkshopEquipment & {
  lastCheck: WorkshopEquipmentCheck | null;
  nextCheckOn: string | null;
  checks: (WorkshopEquipmentCheck & { authorName: string })[];
};

export async function getEquipmentList(orgId: string): Promise<EquipmentRow[]> {
  const supabase = await createClient();
  const [{ data: equipment }, { data: checks }] = await Promise.all([
    supabase
      .from("workshop_equipment")
      .select("*")
      .eq("organization_id", orgId)
      .order("status")
      .order("name"),
    supabase
      .from("workshop_equipment_checks")
      .select("*")
      .eq("organization_id", orgId)
      .order("checked_on", { ascending: false }),
  ]);
  const allChecks = (checks ?? []) as WorkshopEquipmentCheck[];
  const authors = await authorNames(supabase, allChecks.map((c) => c.recorded_by));
  return ((equipment ?? []) as WorkshopEquipment[]).map((eq) => {
    const own = allChecks
      .filter((c) => c.equipment_id === eq.id)
      .map((c) => ({ ...c, authorName: authors.get(c.recorded_by) ?? "" }));
    const last = own[0] ?? null;
    return {
      ...eq,
      purchase_cost: eq.purchase_cost == null ? null : Number(eq.purchase_cost),
      lastCheck: last,
      nextCheckOn: nextCheckDate(last?.checked_on ?? null, eq.uvv_interval_months),
      checks: own,
    };
  });
}

export type WarrantyEntry = {
  key: string;
  title: string;
  detail: string;
  until: string;
  href: string;
};

export async function getWarrantyOverview(orgId: string): Promise<{
  works: WarrantyEntry[];
  equipment: WarrantyEntry[];
  /** Гарантия дилера и пакеты обслуживания — документы машин (123). */
  vehicles: WarrantyEntry[];
}> {
  const supabase = await createClient();
  const [{ data: repairs }, { data: equipment }, { data: vehicleDocs }] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("repairs")
        .select("id, description, work_warranty_until, vehicle_id, vehicles(plate_number, make, model)")
        .eq("organization_id", orgId)
        .not("work_warranty_until", "is", null)
        .order("work_warranty_until")
        .range(from, to),
    ),
    supabase
      .from("workshop_equipment")
      .select("id, name, warranty_until, status")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .not("warranty_until", "is", null)
      .order("warranty_until"),
    readAll((from, to) =>
      supabase
        .from("vehicle_documents")
        .select("id, doc_type, provider, expires_on, vehicle_id, vehicles(plate_number, make, model, is_archived)")
        .eq("organization_id", orgId)
        .in("doc_type", ["warranty", "maintenance_package"])
        .not("expires_on", "is", null)
        .order("expires_on")
        .range(from, to),
    ),
  ]);
  type VehicleDocRow = {
    id: string;
    doc_type: "warranty" | "maintenance_package";
    provider: string | null;
    expires_on: string;
    vehicle_id: string;
    vehicles: { plate_number: string; make: string; model: string; is_archived: boolean } | null;
  };
  type RepairRow = {
    id: string;
    description: string;
    work_warranty_until: string;
    vehicle_id: string;
    vehicles: { plate_number: string; make: string; model: string } | null;
  };
  return {
    works: ((repairs ?? []) as unknown as RepairRow[]).map((r) => ({
      key: `repair-${r.id}`,
      title: r.vehicles ? `${r.vehicles.plate_number} · ${r.vehicles.make} ${r.vehicles.model}` : r.description,
      detail: r.description,
      until: r.work_warranty_until,
      href: `/fleet/${r.vehicle_id}?tab=repairs`,
    })),
    vehicles: ((vehicleDocs ?? []) as unknown as VehicleDocRow[])
      .filter((d) => !d.vehicles?.is_archived)
      .map((d) => ({
        key: `vdoc-${d.id}`,
        title: d.vehicles ? `${d.vehicles.plate_number} · ${d.vehicles.make} ${d.vehicles.model}` : "",
        detail: [d.doc_type === "warranty" ? "Werksgarantie" : "Wartungspaket", d.provider].filter(Boolean).join(" · "),
        until: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
      })),
    equipment: ((equipment ?? []) as { id: string; name: string; warranty_until: string }[]).map(
      (e) => ({
        key: `equipment-${e.id}`,
        title: e.name,
        detail: "",
        until: e.warranty_until,
        href: "/workshop/equipment",
      }),
    ),
  };
}
