// src/lib/maintenance/query.ts
// Server-side reads for the maintenance module. RLS scopes to the org.
import { createClient } from "@/lib/supabase/server";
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
};

export type VehicleOption = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  warranty_expires_at: string | null;
  warranty_dealer_name: string | null;
};

export async function getRepairs(
  orgId: string,
  range?: DateRange | null,
): Promise<RepairListItem[]> {
  const supabase = await createClient();
  let query = supabase.from("repairs").select("*").eq("organization_id", orgId);
  if (range) query = query.gte("occurred_on", range.from).lte("occurred_on", range.to);
  const { data: repairs } = await query.order("occurred_on", { ascending: false });
  const { data: parts } = await supabase
    .from("repair_parts")
    .select("repair_id, cost")
    .eq("organization_id", orgId);
  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model")
    .eq("organization_id", orgId);

  const vMap = new Map((vehicles ?? []).map((v) => [v.id, v]));
  const partsByRepair = new Map<string, number>();
  for (const p of parts ?? []) {
    partsByRepair.set(p.repair_id, (partsByRepair.get(p.repair_id) ?? 0) + Number(p.cost));
  }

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
  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, warranty_expires_at, warranty_dealer_name")
    .eq("id", repair.vehicle_id)
    .maybeSingle();
  const partList = (parts ?? []) as RepairPart[];
  return {
    repair: { ...repair, labor_cost: Number(repair.labor_cost) } as Repair,
    parts: partList.map((p) => ({ ...p, cost: Number(p.cost) })),
    vehicle,
    total: repairTotal(
      Number(repair.labor_cost),
      partList.map((p) => ({ cost: Number(p.cost) })),
    ),
  };
}

export async function getMaintenanceVehicles(orgId: string): Promise<VehicleOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, warranty_expires_at, warranty_dealer_name")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");
  return (data ?? []) as VehicleOption[];
}

export async function getMaintenanceReport(orgId: string) {
  return getRepairs(orgId);
}
