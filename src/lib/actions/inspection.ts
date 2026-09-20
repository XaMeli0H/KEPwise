// src/lib/actions/inspection.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { insertOdometerPoint, needsOdometerPoint } from "@/lib/fleet/odometer-point";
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

  // Пробег из обхода — такая же точка журнала, как внесённая руками: число
  // назвал человек. Своя колонка `vehicle_inspections.odometer` остаётся — это
  // часть самой записи осмотра.
  //
  // `update vehicles.current_odometer` отсюда убран: счётчик считает триггер 157
  // по живым точкам и поднимает его только вверх. Показание, не попавшее в
  // журнал, не видел ни расчёт расхода, ни обход одометра, и первое же
  // аннулирование точки этой машины стирало его пересчётом.
  if (needsOdometerPoint(input.odometer)) {
    const pointError = await insertOdometerPoint(supabase, {
      orgId,
      vehicleId: input.vehicleId,
      odometer: input.odometer,
      recordedBy: session.userId,
      source: "manual",
    });
    if (pointError) throw new Error(pointError);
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
