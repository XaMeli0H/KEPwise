// src/lib/actions/maintenance.ts
"use server";

import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import type { RepairSeverity, RepairStatus } from "@/types/database";

async function requireMaintenanceAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "maintenance")) {
    throw new ActionError("Forbidden");
  }
  return session;
}

export type RepairInput = {
  vehicleId: string;
  occurredOn: string;
  severity: RepairSeverity;
  description: string;
  isExternal: boolean;
  serviceName?: string;
  underWarranty: boolean;
  isService?: boolean; // плановое ТО — при завершении обнуляет счётчик «До ТО»
  status: RepairStatus;
  laborCost: number;
  invoiceNumber?: string;
  odometer?: number | null;
  comment?: string;
  workWarrantyUntil?: string | null; // гарантия на выполненную работу
};

export async function addRepair(input: RepairInput) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  await assertOwned(supabase, "vehicles", input.vehicleId, session.organization!.id, "vehicle_not_found");
  const { data, error } = await supabase
    .from("repairs")
    .insert({
      organization_id: session.organization!.id,
      vehicle_id: input.vehicleId,
      occurred_on: input.occurredOn,
      severity: input.severity,
      description: input.description,
      is_external: input.isExternal,
      service_name: input.serviceName ?? "",
      under_warranty: input.underWarranty,
      is_service: input.isService ?? false,
      status: input.status,
      labor_cost: input.laborCost,
      invoice_number: input.invoiceNumber ?? "",
      odometer: input.odometer ?? null,
      comment: input.comment ?? "",
      work_warranty_until: input.workWarrantyUntil || null,
      recorded_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
  return data.id as string;
}

export async function updateRepair(input: { id: string } & Partial<RepairInput>) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.occurredOn !== undefined) patch.occurred_on = input.occurredOn;
  if (input.severity !== undefined) patch.severity = input.severity;
  if (input.description !== undefined) patch.description = input.description;
  if (input.isExternal !== undefined) patch.is_external = input.isExternal;
  if (input.serviceName !== undefined) patch.service_name = input.serviceName;
  if (input.underWarranty !== undefined) patch.under_warranty = input.underWarranty;
  if (input.isService !== undefined) patch.is_service = input.isService;
  if (input.status !== undefined) patch.status = input.status;
  if (input.laborCost !== undefined) patch.labor_cost = input.laborCost;
  if (input.invoiceNumber !== undefined) patch.invoice_number = input.invoiceNumber;
  if (input.odometer !== undefined) patch.odometer = input.odometer;
  if (input.comment !== undefined) patch.comment = input.comment;
  if (input.workWarrantyUntil !== undefined) patch.work_warranty_until = input.workWarrantyUntil || null;
  const { error } = await supabase
    .from("repairs")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

/**
 * Начать ремонт. Кроме статуса «в процессе» — переводит машину в «На ремонте»
 * (если она ещё не там), чтобы статус авто отражал реальность. Пишем событие.
 */
export async function startRepairWork(input: { id: string }) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: repair, error } = await supabase
    .from("repairs")
    .update({ status: "in_progress" })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("vehicle_id")
    .single();
  if (error) throw new Error(error.message);

  const vehicleId = repair.vehicle_id as string;
  const { data: v } = await supabase
    .from("vehicles")
    .select("status")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (v && v.status !== "in_maintenance") {
    await supabase
      .from("vehicles")
      .update({ status: "in_maintenance" })
      .eq("id", vehicleId)
      .eq("organization_id", orgId);
    await supabase.from("vehicle_status_events").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      previous_status: v.status,
      new_status: "in_maintenance",
      event_type: "repair_started",
      actor_id: session.userId,
      comment: "",
    });
  }

  revalidatePath("/maintenance", "layout");
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/fleet");
}

/**
 * Завершить ремонт. Кроме статуса «готов» — освобождает машину: если она была в
 * «Простой»/«На ремонте» и других незакрытых ремонтов не осталось, переводим её в
 * «На базе» (свободна, можно назначить водителя). Пишем событие в историю.
 */
export async function completeRepair(input: { id: string; laborCost?: number }) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const patch: Record<string, unknown> = { status: "done" };
  if (input.laborCost !== undefined) patch.labor_cost = input.laborCost;
  const { data: repair, error } = await supabase
    .from("repairs")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("vehicle_id, is_service")
    .single();
  if (error) throw new Error(error.message);

  const vehicleId = repair.vehicle_id as string;

  // Плановое ТО → обнуляем счётчик «До ТО»: last_service_odometer = текущий пробег.
  if (repair.is_service) {
    const { data: vo } = await supabase
      .from("vehicles")
      .select("current_odometer")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .single();
    if (vo) {
      await supabase
        .from("vehicles")
        .update({ last_service_odometer: vo.current_odometer })
        .eq("id", vehicleId)
        .eq("organization_id", orgId);
    }
  }
  // Остались ли ещё незакрытые ремонты у этой машины?
  const { data: pending } = await supabase
    .from("repairs")
    .select("id")
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .neq("status", "done")
    .limit(1);

  if (!pending || pending.length === 0) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("status")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .single();
    if (v && (v.status === "out_of_service" || v.status === "in_maintenance")) {
      await supabase
        .from("vehicles")
        .update({ status: "at_base" })
        .eq("id", vehicleId)
        .eq("organization_id", orgId);
      await supabase.from("vehicle_status_events").insert({
        organization_id: orgId,
        vehicle_id: vehicleId,
        previous_status: v.status,
        new_status: "at_base",
        event_type: "repaired",
        actor_id: session.userId,
        comment: "",
      });
    }
  }

  revalidatePath("/maintenance", "layout");
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/fleet");
}

/**
 * Единая форма ремонта (создание/правка) + согласование статуса машины.
 * - стадия «В процессе» → авто «На ремонте»
 * - стадия «Готов»     → авто «На базе» (свободна) + обнуление ТО при is_service
 * - стадия «Запланирован» + breakdown (Авто сломалось) → авто «Простой»
 */
export async function saveRepair(input: {
  id?: string;
  vehicleId: string;
  description: string;
  severity: RepairSeverity;
  status: RepairStatus;
  isService: boolean;
  laborCost?: number;
  partsCost?: number; // агрегатная стоимость запчастей (одной строкой)
  workWarrantyUntil?: string | null; // гарантия на выполненную работу
  breakdown?: boolean;
}): Promise<string> {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  let repairId = input.id ?? "";
  if (repairId) {
    const { error } = await supabase
      .from("repairs")
      .update({
        description: input.description,
        severity: input.severity,
        status: input.status,
        is_service: input.isService,
        ...(input.laborCost !== undefined ? { labor_cost: input.laborCost } : {}),
        ...(input.workWarrantyUntil !== undefined
          ? { work_warranty_until: input.workWarrantyUntil || null }
          : {}),
      })
      .eq("id", repairId)
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabase
      .from("repairs")
      .insert({
        organization_id: orgId,
        vehicle_id: input.vehicleId,
        occurred_on: todayIn(session.organization!.timezone),
        severity: input.severity,
        description: input.description,
        is_external: false,
        service_name: "",
        under_warranty: false,
        is_service: input.isService,
        status: input.status,
        labor_cost: input.laborCost ?? 0,
        invoice_number: "",
        comment: "",
        work_warranty_until: input.workWarrantyUntil || null,
        recorded_by: session.userId,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    repairId = data.id as string;
  }

  // Стоимость запчастей одной строкой: заменяем агрегатную запись (детальные
  // позиции можно вести внутри ремонта инлайн — там полный список).
  if (input.partsCost !== undefined) {
    // «Удалить агрегат, вставить новый»: если удаление молча отказало, строк
    // становится две и стоимость ремонта удваивается. Сверяем число.
    const { data: existing } = await supabase
      .from("repair_parts")
      .select("id")
      .eq("repair_id", repairId)
      .eq("organization_id", orgId);
    const { data: removed, error: delErr } = await supabase
      .from("repair_parts")
      .delete()
      .eq("repair_id", repairId)
      .eq("organization_id", orgId)
      .select("id");
    if (delErr) throw new Error(delErr.message);
    if ((existing?.length ?? 0) > (removed?.length ?? 0)) throw new ActionError("errNoRightsHere");
    if (input.partsCost > 0) {
      await supabase.from("repair_parts").insert({
        organization_id: orgId,
        repair_id: repairId,
        name: "Запчасти",
        part_number: "",
        supplier: "",
        cost: input.partsCost,
        install_odometer: null,
      });
    }
  }

  // Согласуем статус машины со стадией ремонта.
  if (input.status === "in_progress") {
    await startRepairWork({ id: repairId });
  } else if (input.status === "done") {
    await completeRepair({ id: repairId });
  } else if (input.status === "open" && input.breakdown) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("status")
      .eq("id", input.vehicleId)
      .eq("organization_id", orgId)
      .single();
    if (v && (v.status === "active" || v.status === "at_base" || v.status === "reserved")) {
      await supabase
        .from("vehicles")
        .update({ status: "out_of_service" })
        .eq("id", input.vehicleId)
        .eq("organization_id", orgId);
      await supabase.from("vehicle_status_events").insert({
        organization_id: orgId,
        vehicle_id: input.vehicleId,
        previous_status: v.status,
        new_status: "out_of_service",
        event_type: "breakdown",
        actor_id: session.userId,
        comment: input.description || "",
      });
    }
  }

  revalidatePath("/maintenance", "layout");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/fleet");
  return repairId;
}

/** Быстрый перевод стадии из списка (форма с hidden id + to). */
export async function advanceRepairStage(formData: FormData) {
  const id = String(formData.get("id"));
  const to = String(formData.get("to")) as RepairStatus;
  if (to === "done") {
    await completeRepair({ id });
  } else if (to === "in_progress") {
    await startRepairWork({ id });
  } else {
    await updateRepair({ id, status: to });
  }
}

export async function deleteRepair(id: string) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("repairs")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

export type RepairPartInput = {
  repairId: string;
  name: string;
  partNumber?: string;
  supplier?: string;
  cost: number;
  installOdometer?: number | null;
};

export async function addRepairPart(input: RepairPartInput) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  await assertOwned(supabase, "repairs", input.repairId, session.organization!.id, "repair_not_found");
  const { error } = await supabase.from("repair_parts").insert({
    organization_id: session.organization!.id,
    repair_id: input.repairId,
    name: input.name,
    part_number: input.partNumber ?? "",
    supplier: input.supplier ?? "",
    cost: input.cost,
    install_odometer: input.installOdometer ?? null,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

export async function deleteRepairPart(id: string) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("repair_parts")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}
