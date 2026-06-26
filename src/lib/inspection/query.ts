// src/lib/inspection/query.ts
import { createClient } from "@/lib/supabase/server";
import type { VehicleInspection } from "@/types/database";
import { isInspectionDue } from "./calc";

export type InspectionRow = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  driverName: string | null;
  lastInspectedOn: string | null;
  condition: number | null;
  odometer: number | null;
  due: boolean;
};

/** По одному ряду на активное авто: последний осмотр + признак «нужен обход». */
export async function getInspectionOverview(orgId: string): Promise<InspectionRow[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: vehicles }, { data: inspections }, { data: employees }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number"),
    supabase
      .from("vehicle_inspections")
      .select("vehicle_id, inspected_on, condition, odometer")
      .eq("organization_id", orgId)
      .order("inspected_on", { ascending: false }),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
  ]);

  // Последний осмотр на авто (список уже отсортирован по дате убыв.).
  const latest = new Map<string, { inspected_on: string; condition: number | null; odometer: number | null }>();
  for (const i of inspections ?? []) {
    if (!latest.has(i.vehicle_id)) {
      latest.set(i.vehicle_id, {
        inspected_on: i.inspected_on,
        condition: i.condition,
        odometer: i.odometer,
      });
    }
  }
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  return (vehicles ?? []).map((v) => {
    const l = latest.get(v.id) ?? null;
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      driverName: v.assigned_employee_id ? nameById.get(v.assigned_employee_id) ?? null : null,
      lastInspectedOn: l?.inspected_on ?? null,
      condition: l?.condition ?? null,
      odometer: l?.odometer ?? null,
      due: isInspectionDue(l?.inspected_on ?? null, today),
    };
  });
}

/** История осмотров одного авто (новые сверху). */
export async function getVehicleInspections(
  orgId: string,
  vehicleId: string,
): Promise<VehicleInspection[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("vehicle_inspections")
    .select("*")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .order("inspected_on", { ascending: false });
  return (data as VehicleInspection[]) ?? [];
}
