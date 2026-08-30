// Серверная (I/O), но НЕ "use server" — переиспользуется несколькими server
// actions (fleet.ts, vehicle-handover-actions.ts). Экспорт из файла "use server"
// становится публичным action-id без гарда; здесь функция вызывается только
// изнутри уже проверенных экшенов, гард не нужен и не должен дублироваться.
import type { createClient } from "@/lib/supabase/server";

// Ведёт историю назначений водителя (vehicle_assignments): при смене водителя
// закрывает текущую открытую запись (released_at) и открывает новую. Это и есть
// основа «кто был за рулём в дату X» — поэтому вызывается на каждом пути смены
// (fleet.ts, replaceDriverVehicle в vehicle-handover-actions.ts).
export async function syncVehicleAssignment(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  vehicleId: string,
  newDriverId: string | null,
  actorId: string,
) {
  const { data: open } = await supabase
    .from("vehicle_assignments")
    .select("id, employee_id")
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .is("released_at", null)
    .order("assigned_at", { ascending: false })
    .limit(1);
  const current = open?.[0]?.employee_id ?? null;
  if (current === (newDriverId ?? null)) return; // без изменений

  if (open?.[0]) {
    await supabase
      .from("vehicle_assignments")
      .update({ released_at: new Date().toISOString() })
      .eq("id", open[0].id);
  }
  if (newDriverId) {
    await supabase.from("vehicle_assignments").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      employee_id: newDriverId,
      assigned_by: actorId,
      comment: "",
    });
  }
}
