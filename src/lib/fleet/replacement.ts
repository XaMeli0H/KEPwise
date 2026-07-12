// src/lib/fleet/replacement.ts
import { createClient } from "@/lib/supabase/server";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import type { VehicleType } from "@/types/database";

export type FreeVehicle = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  vehicle_type: VehicleType;
};

/**
 * Свободные авто для замены: без водителя, не архив, статус active/at_base/reserved.
 * Опционально приоритет того же типа (UI может показать все, но пометить совпадение).
 */
export async function getFreeVehicles(
  orgId: string,
  opts?: { excludeVehicleId?: string },
): Promise<FreeVehicle[]> {
  const supabase = await createClient();
  let q = supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, vehicle_type")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .is("assigned_employee_id", null)
    .in("status", ["active", "at_base", "reserved"])
    .order("fleet_number");
  if (opts?.excludeVehicleId) q = q.neq("id", opts.excludeVehicleId);
  const { data } = await q;
  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  return ((data as FreeVehicle[]) ?? []).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
}
