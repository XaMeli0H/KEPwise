// src/lib/actions/scheduling.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import type { LeaveStatus, LeaveType } from "@/types/database";

async function requireSchedulingAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "scheduling") ||
    canEditModule(session, "hr");
  if (!canAccess) throw new Error("Forbidden");
  return session;
}

export async function createTour(input: {
  tour_number: string;
  zone?: string | null;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("tours").insert({
    organization_id: session.organization!.id,
    tour_number: input.tour_number,
    zone: input.zone ?? null,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/scheduling");
}

// Закрепление тура за сотрудником — зеркало vehicles.assigned_employee_id:
// на туре один ответственный, у сотрудника туров может быть несколько
// (unique-индекса нет намеренно). employee_id = null — снять закрепление.
export async function assignTourToEmployee(input: {
  tour_id: string;
  employee_id: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireSchedulingAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { error } = await supabase
    .from("tours")
    .update({ assigned_employee_id: input.employee_id })
    .eq("id", input.tour_id)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: input.tour_id,
    action: input.employee_id ? "assigned" : "unassigned",
    payload: { employee_id: input.employee_id },
  });
  revalidatePath("/scheduling");
  if (input.employee_id) revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
  return { ok: true };
}

export async function assignVehicleTour(input: {
  vehicle_id: string;
  tour_id: string | null;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicles")
    .update({ tour_id: input.tour_id })
    .eq("id", input.vehicle_id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/scheduling");
  revalidatePath(`/fleet/${input.vehicle_id}`);
}

export async function addLeave(input: {
  employee_id: string;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  status?: LeaveStatus;
  note?: string;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data, error } = await supabase
    .from("leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
      status: input.status ?? "planned",
      note: input.note ?? "",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: data.id,
    action: "created",
    payload: {
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
    },
  });
  revalidatePath("/scheduling");
}

export async function setLeaveStatus(input: {
  id: string;
  status: LeaveStatus;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("leaves")
    .update({ status: input.status })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: input.id,
    action: input.status === "approved" ? "approved" : "status_changed",
    payload: { status: input.status },
  });
  revalidatePath("/scheduling");
}

export async function deleteLeave(input: { id: string }) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("leaves")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: input.id,
    action: "deleted",
    payload: {},
  });
  revalidatePath("/scheduling");
}
