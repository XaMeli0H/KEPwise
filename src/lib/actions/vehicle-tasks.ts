// src/lib/actions/vehicle-tasks.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { explainDbError } from "./explain-error";
import { fleetTaskAssignees } from "@/lib/vehicle-tasks/assignees";
import type { VehicleTaskType } from "@/types/database";

async function requireFleetAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fleet")) {
    throw refuseEdit(session);
  }
  return session;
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

  // Выбрали исполнителя — он один. Не выбрали — обоим ответственным за автопарк
  // (271): одна задача на двоих, а не две копии; никого — без исполнителя.
  const [assignedTo, coAssignedTo] =
    input.assignedTo !== undefined
      ? [input.assignedTo, null]
      : await fleetTaskAssignees(supabase, orgId);

  const { error } = await supabase.from("vehicle_tasks").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    title: input.title,
    description: input.description ?? "",
    task_type: input.taskType,
    due_date: input.dueDate || null,
    assigned_to: assignedTo || null,
    co_assigned_to: coAssignedTo && coAssignedTo !== assignedTo ? coAssignedTo : null,
    created_by: session.userId,
  });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/reminders");
}

/**
 * «Закрыл первый» держит база (271, Р.6): обновляем только открытую задачу. Второе
 * нажатие (второй ответственный, двойной тап) получает ноль строк — и подпись
 * «выполнил» первого не перезаписывается.
 */
export async function completeVehicleTask(id: string, vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: updated, error } = await supabase
    .from("vehicle_tasks")
    .update({ status: "done", done_at: new Date().toISOString(), done_by: session.userId })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "open")
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) {
    revalidatePath(`/fleet/${vehicleId}`);
    throw new ActionError((await taskStatus(supabase, id, orgId)) === "done" ? "taskAlreadyDone" : "errNoRightsHere");
  }
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/reminders");
}

/** «Открыть снова» — только выполненную: открытую второй раз не трогаем. */
export async function reopenVehicleTask(id: string, vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: updated, error } = await supabase
    .from("vehicle_tasks")
    .update({ status: "open", done_at: null, done_by: null })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "done")
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) {
    revalidatePath(`/fleet/${vehicleId}`);
    throw new ActionError((await taskStatus(supabase, id, orgId)) === "open" ? "taskAlreadyOpen" : "errNoRightsHere");
  }
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/reminders");
}

/** Статус задачи после отказа обновления: чтобы назвать причину, а не «Ошибка». */
async function taskStatus(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
  orgId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("vehicle_tasks")
    .select("status")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  return (data?.status as string | undefined) ?? null;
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
