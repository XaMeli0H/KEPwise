// src/lib/actions/inspection.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import type { InspectionEquipmentKey } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";

async function requireInspectionAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "inspection") ||
    canEditModule(session, "fleet");
  if (!ok) throw new ActionError("Forbidden");
  return session;
}

export async function addInspection(input: {
  vehicleId: string;
  inspectedOn: string;
  odometer?: number | null;
  condition?: number | null;
  equipment: Partial<Record<InspectionEquipmentKey, boolean>>;
  notes?: string;
}) {
  const session = await requireInspectionAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicleId, orgId, "vehicle_not_found");

  const { error } = await supabase.from("vehicle_inspections").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    inspected_on: input.inspectedOn,
    odometer: input.odometer ?? null,
    condition: input.condition ?? null,
    equipment: input.equipment,
    notes: input.notes ?? "",
    inspected_by: session.userId,
  });
  if (error) throw new Error(error.message);

  // Пробег из обхода обновляет одометр авто, если он больше текущего.
  if (input.odometer != null) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("current_odometer")
      .eq("id", input.vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (v && input.odometer > (v.current_odometer ?? 0)) {
      await supabase
        .from("vehicles")
        .update({ current_odometer: input.odometer })
        .eq("id", input.vehicleId)
        .eq("organization_id", orgId);
    }
  }

  await trackAction(session, "addInspection", "ok");
  revalidatePath("/inspection");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/reminders");
}

export async function deleteInspection(id: string, vehicleId: string) {
  const session = await requireInspectionAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicle_inspections")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/inspection");
  revalidatePath(`/fleet/${vehicleId}`);
}
