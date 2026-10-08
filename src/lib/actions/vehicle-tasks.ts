// src/lib/actions/vehicle-tasks.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { explainDbError } from "./explain-error";
import type { VehicleTaskType } from "@/types/database";

async function requireFleetAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fleet")) {
    throw refuseEdit(session);
  }
  return session;
}

/** member_id ответственного за автопарк, либо null. */
async function fleetResponsibleMemberId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("org_responsibilities")
    .select("member_id")
    .eq("organization_id", orgId)
    .eq("category", "fleet")
    .maybeSingle();
  return (data?.member_id as string) ?? null;
}

export async function createVehicleTask(input: {
  vehicleId: string;
  title: string;
  description?: string;
  taskType: VehicleTaskType;
  dueDate?: string | null;
  assignedTo?: string | null;
}) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicleId, orgId, "vehicle_not_found");

  const assignedTo =
    input.assignedTo !== undefined
      ? input.assignedTo
      : await fleetResponsibleMemberId(supabase, orgId);

  const { error } = await supabase.from("vehicle_tasks").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    title: input.title,
    description: input.description ?? "",
    task_type: input.taskType,
    due_date: input.dueDate || null,
    assigned_to: assignedTo || null,
    created_by: session.userId,
  });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/reminders");
}

export async function completeVehicleTask(id: string, vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicle_tasks")
    .update({ status: "done", done_at: new Date().toISOString(), done_by: session.userId })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/reminders");
}

export async function reopenVehicleTask(id: string, vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicle_tasks")
    .update({ status: "open", done_at: null, done_by: null })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/reminders");
}

export async function deleteVehicleTask(id: string, vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const { data: removed, error } = await supabase
    .from("vehicle_tasks")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — отказ политики, а не «удалено» (правило .delete()).
  if (!removed?.length) throw new ActionError("errNoRightsHere");
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/reminders");
}
