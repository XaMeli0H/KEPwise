// src/lib/fleet/replacement.ts
import { createClient } from "@/lib/supabase/server";
import { comparePlates } from "@/lib/fleet/sort";
import type { VehicleType } from "@/types/database";

export type FreeVehicle = {
  id: string;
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
    .select("id, plate_number, make, model, vehicle_type")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .is("assigned_employee_id", null)
    .in("status", ["active", "at_base", "reserved"])
    .order("plate_number");
  if (opts?.excludeVehicleId) q = q.neq("id", opts.excludeVehicleId);
  const { data } = await q;
  // По цифрам госномера, как в «Автопарке» (23.10: номер парка людям не показываем).
  return ((data as FreeVehicle[]) ?? []).sort((a, b) => comparePlates(a.plate_number, b.plate_number));
}
