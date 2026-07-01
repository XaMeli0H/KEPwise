"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import type { DamageMark, SaveInspectionResult } from "@/types/vehicle-inspection";

// Сохранить осмотр повреждений: запись + отметки по зонам. Мультиарендно (organization_id),
// доступ по модулю inspection/fleet.
export async function saveVehicleInspection(
  vehicleId: string,
  damages: DamageMark[],
): Promise<SaveInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    return { success: false, error: "forbidden" };
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: inspection, error: inspectionError } = await supabase
    .from("vehicle_damage_inspections")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      created_by: session.userId,
      status: "submitted",
      submitted_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (inspectionError || !inspection) {
    return { success: false, error: inspectionError?.message ?? "save_failed" };
  }

  if (damages.length > 0) {
    const rows = damages.map((damage) => ({
      organization_id: orgId,
      inspection_id: inspection.id,
      view: damage.view,
      zone_id: damage.zoneId,
      label: damage.label,
      severity: damage.severity ?? null,
      comment: damage.comment ?? null,
      photo_url: damage.photoUrl ?? null,
    }));

    const { error: damagesError } = await supabase.from("vehicle_damage_marks").insert(rows);
    if (damagesError) return { success: false, error: damagesError.message };
  }

  revalidatePath(`/fleet/${vehicleId}`);
  return { success: true, inspectionId: inspection.id };
}
