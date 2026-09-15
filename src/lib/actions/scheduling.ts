// src/lib/actions/scheduling.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { assertOwned } from "./ownership";
import type { LeaveStatus, LeaveType } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";

async function requireSchedulingAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "scheduling") ||
    canEditModule(session, "hr");
  if (!canAccess) throw new ActionError("Forbidden");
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

// Новый тур прямо из карточки сотрудника: find-or-create по номеру + сразу
// закрепление. Возвращает тур для мгновенного обновления списка на клиенте.
export async function createTourForEmployee(input: {
  tour_number: string;
  /** Почтовый индекс / зона тура — задаётся при создании тура. */
  zone?: string | null;
  employee_id: string;
}): Promise<{ ok: boolean; tour?: { id: string; tour_number: string }; error?: string }> {
  let session;
  try {
    session = await requireSchedulingAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const number = input.tour_number.trim();
  if (!number) return { ok: false, error: "empty" };
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const tour = await findOrCreateTour(supabase, orgId, number, input.zone);
  if (!tour) return { ok: false, error: "create_failed" };
  // Номер мог существовать в архиве — возвращаем тур в работу.
  const { error } = await supabase
    .from("tours")
    .update({ assigned_employee_id: input.employee_id, is_active: true })
    .eq("id", tour.id)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: tour.id,
    action: "assigned",
    payload: { employee_id: input.employee_id, created_inline: true },
  });
  await trackAction(session, "createTourForEmployee", "ok");
  revalidatePath("/scheduling");
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
  return { ok: true, tour };
}

// Архив вместо удаления (правило проекта): is_active=false убирает тур из всех
// селектов, история жалоб/машин со ссылкой на тур не теряется.
export async function setTourActive(input: {
  tour_id: string;
  is_active: boolean;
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
    .update({
      is_active: input.is_active,
      // Архивный тур никого не держит — закрепление снимается.
      ...(input.is_active ? {} : { assigned_employee_id: null }),
    })
    .eq("id", input.tour_id)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: input.tour_id,
    action: input.is_active ? "restored" : "archived",
    payload: {},
  });
  revalidatePath("/scheduling");
  revalidatePath("/employees");
  return { ok: true };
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
  // Порядок дат: БД не имеет CHECK (ends_on >= starts_on) — валидируем здесь.
  // Даты в формате YYYY-MM-DD → лексикографическое сравнение корректно.
  if (input.ends_on < input.starts_on) throw new ActionError("invalid_date_range");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");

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

  const { data: removed, error } = await supabase
    .from("leaves")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!removed?.length) throw new ActionError("errNoRightsHere");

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
