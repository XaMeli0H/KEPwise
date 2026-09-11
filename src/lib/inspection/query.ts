// src/lib/inspection/query.ts
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import type { VehicleInspection } from "@/types/database";
import { isInspectionDue, nextInspectionDue, INSPECTION_INTERVAL_MONTHS } from "./calc";

export type VehicleInspectionRow = VehicleInspection & { authorName: string };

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
  nextDue: string | null;
  // Дней до обхода: null = осмотров не было (нужен сейчас); ≤0 = просрочен.
  daysUntil: number | null;
};

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** По одному ряду на активное авто: последний осмотр + признак «нужен обход». */
export async function getInspectionOverview(orgId: string): Promise<InspectionRow[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: vehicles }, { data: inspections }, { data: employees }, { data: org }] =
    await Promise.all([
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
      supabase
        .from("organizations")
        .select("inspection_interval_months")
        .eq("id", orgId)
        .maybeSingle(),
    ]);
  const interval = org?.inspection_interval_months ?? INSPECTION_INTERVAL_MONTHS;
  // Номера теперь числовые (миграция 063) — сортируем численно, не по алфавиту.
  (vehicles ?? []).sort((a, b) => compareFleetNumbers(a.fleet_number as string, b.fleet_number as string));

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
    const last = l?.inspected_on ?? null;
    const nextDue = nextInspectionDue(last, interval);
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      driverName: v.assigned_employee_id ? nameById.get(v.assigned_employee_id) ?? null : null,
      lastInspectedOn: last,
      condition: l?.condition ?? null,
      odometer: l?.odometer ?? null,
      due: isInspectionDue(last, today, interval),
      nextDue,
      daysUntil: nextDue ? daysBetween(today, nextDue) : null,
    };
  });
}

/** История осмотров одного авто (новые сверху). */
export async function getVehicleInspections(
  orgId: string,
  vehicleId: string,
): Promise<VehicleInspectionRow[]> {
  const supabase = await createClient();
  const { data } = await readAll((from, to) =>
      supabase.from("vehicle_inspections")
    .select("*")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .order("inspected_on", { ascending: false }).range(from, to),
    );
  const rows = (data as VehicleInspection[]) ?? [];
  const authors = await authorNames(supabase, rows.map((r) => r.inspected_by));
  return rows.map((r) => ({ ...r, authorName: authors.get(r.inspected_by ?? "") ?? "" }));
}
