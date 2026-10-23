// src/lib/fleet/occupancy.ts
// Какие сотрудники уже закреплены за активным (неархивным) авто и каким именно.
// Используется в форме авто, чтобы помечать занятых водителей.
import { createClient } from "@/lib/supabase/server";

/** employeeId -> госномер авто, за которым он закреплён (без архивных). До 23.10 — номер парка. */
export async function getDriverOccupancy(
  orgId: string,
  excludeVehicleId?: string,
): Promise<Record<string, string>> {
  const supabase = await createClient();
  let query = supabase
    .from("vehicles")
    .select("id, plate_number, assigned_employee_id")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .not("assigned_employee_id", "is", null);
  if (excludeVehicleId) query = query.neq("id", excludeVehicleId);

  const { data } = await query;
  const map: Record<string, string> = {};
  for (const v of data ?? []) {
    if (v.assigned_employee_id) map[v.assigned_employee_id] = v.plate_number as string;
  }
  return map;
}
