// src/lib/actions/maintenance.ts
"use server";

import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { todayIn } from "@/lib/i18n/datetime";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import type { RepairSeverity, RepairStatus } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";
import {
  REPAIR_POINT_COLUMNS,
  syncRepairServicePoint,
  type RepairPointRow,
} from "@/lib/workshop/service-point-server";
import { syncLastServiceOdometer } from "@/lib/maintenance/service-counter-server";

async function requireMaintenanceAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "maintenance")) {
    throw refuseEdit(session);
  }
  return session;
}

type Session = Awaited<ReturnType<typeof requireMaintenanceAccess>>;
type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Смена статуса машины из ремонта (F-R1, 27.09). Статус машины — право автопарка:
 * политика `vehicles update` пускает только `fleet: edit`, а у мастерской без
 * автопарка UPDATE молча давал ноль строк — ремонт заведён, машина «в работе».
 * Поэтому: без права автопарка статус не трогаем вовсе (его ставит автопарк, экран
 * это объясняет), а с правом — сверяем число строк и отказ показываем.
 */
async function setVehicleStatusFromRepair(
  supabase: Supabase,
  session: Session,
  vehicleId: string,
  previous: string,
  next: string,
  eventType: string,
  comment: string,
): Promise<boolean> {
  if (!canEditModule(session, "fleet")) return false;
  const orgId = session.organization!.id;
  const { data: updated, error } = await supabase
    .from("vehicles")
    .update({ status: next })
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!updated || updated.length === 0) throw new ActionError("errNoRightsHere");
  const { error: evErr } = await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: vehicleId,
    previous_status: previous,
    new_status: next,
    event_type: eventType,
    actor_id: session.userId,
    comment,
  });
  if (evErr) throw new Error(evErr.message);
  return true;
}

/** Регламент живёт на компании, не на локации (143). */
function companyOf(session: Session): string {
  return session.company?.id ?? session.organization!.id;
}

/**
 * Состояние ремонта, нужное точке отсчёта, — читать ДО записи. Прогон 14.09:
 * `saveRepair` сначала писал `status: "done"`, а потом `completeRepair` читал
 * статус оттуда же, получал «уже закрыт» и точку не двигал никогда.
 */
async function readRepairPoint(supabase: Supabase, orgId: string, id: string): Promise<RepairPointRow> {
  const { data, error } = await supabase
    .from("repairs")
    .select(REPAIR_POINT_COLUMNS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionError("not_found");
  return data as unknown as RepairPointRow;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkOdometer(value: number | null | undefined): void {
  if (value == null) return;
  // Потолок один на всё приложение (odometer-point.ts): форма, импорт, передачи, CAN.
  if (!Number.isInteger(value) || value < 0 || value > MAX_ODOMETER) throw new ActionError("invalid_amount");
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
  if (input.occurredOn !== undefined && !ISO_DATE.test(input.occurredOn)) throw new ActionError("invalid_date");
  checkOdometer(input.odometer);

  // Стадия, пробег или дата меняют точку регламента: возврат в работу откатывает
  // её к снимку, «готов» ставит, правка пробега закрытого ремонта обновляет.
  if (input.status !== undefined || input.odometer !== undefined || input.occurredOn !== undefined) {
    const before = await readRepairPoint(supabase, session.organization!.id, input.id);
    await syncRepairServicePoint(supabase, session.organization!.id, companyOf(session), before, {
      ...before,
      status: input.status ?? before.status,
      odometer: input.odometer !== undefined ? input.odometer : before.odometer,
      occurred_on: input.occurredOn ?? before.occurred_on,
    });
  }

  const { data: updated, error } = await supabase
    .from("repairs")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .select("vehicle_id, is_service")
    .maybeSingle();
  if (error) throw new Error(error.message);

  // Счётчик «До ТО» — производная от закрытых ТО, поэтому пересчитываем после
  // ЛЮБОЙ правки, которая могла на него повлиять: пробег, дата, стадия, снятая
  // галочка «плановое ТО». Без этого поправленный пробег ТО оставался бы в
  // счётчике старым числом, и человек не понимал бы, почему «до ТО» не сошлось.
  if (
    updated &&
    (input.odometer !== undefined ||
      input.occurredOn !== undefined ||
      input.status !== undefined ||
      input.isService !== undefined)
  ) {
    await syncLastServiceOdometer(supabase, session.organization!.id, updated.vehicle_id as string);
  }
  revalidatePath("/maintenance", "layout");
  if (updated) revalidatePath(`/fleet/${updated.vehicle_id as string}`);
}

/**
 * Начать ремонт. Кроме статуса «в процессе» — переводит машину в «На ремонте»
 * (если она ещё не там), чтобы статус авто отражал реальность. Пишем событие.
 */
export async function startRepairWork(input: { id: string }) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Закрытый ремонт вернули в работу — точка регламента возвращается к снимку.
  const before = await readRepairPoint(supabase, orgId, input.id);
  if (before.status === "done") {
    await syncRepairServicePoint(supabase, orgId, companyOf(session), before, {
      ...before,
      status: "in_progress",
    });
  }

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
    await setVehicleStatusFromRepair(supabase, session, vehicleId, v.status, "in_maintenance", "repair_started", "");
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
  // Точку регламента двигаем ТОЛЬКО на переходе «не готов → готов» (решает
  // `repairPointTransition`): правка стоимости у уже закрытого ремонта второй раз
  // переставляла бы её. Точку ставим ДО смены статуса: сорвалась запись точки —
  // ремонт остаётся открытым, и повторное закрытие её поставит.
  const before = await readRepairPoint(supabase, orgId, input.id);
  await syncRepairServicePoint(supabase, orgId, companyOf(session), before, { ...before, status: "done" });

  const { data: repair, error } = await supabase
    .from("repairs")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id, vehicle_id, is_service")
    .single();
  if (error) throw new Error(error.message);

  const vehicleId = repair.vehicle_id as string;

  // Плановое ТО → счётчик «До ТО» считаем от ПОСЛЕДНЕГО закрытого ТО, а не от
  // текущего пробега машины: ТО, занесённое задним числом (сделали на 25 000,
  // записали на 40 000), иначе дарило машине разницу. Подробности — в шапке
  // `service-counter-server.ts`.
  if (repair.is_service) {
    await syncLastServiceOdometer(supabase, orgId, vehicleId);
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
      await setVehicleStatusFromRepair(supabase, session, vehicleId, v.status, "at_base", "repaired", "");
    }
  }

  await trackAction(session, "completeRepair", "ok");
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
  /** Пункт регламента (143): при закрытии ремонта двигает точку отсчёта. */
  serviceItemId?: string | null;
  /** Пробег в день ремонта: от него считается точка регламента. Пусто — текущий пробег машины. */
  odometer?: number | null;
  /** Дата ремонта; не задана — сегодня в поясе фирмы. */
  occurredOn?: string;
  breakdown?: boolean;
}): Promise<string> {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  if (input.occurredOn !== undefined && !ISO_DATE.test(input.occurredOn)) throw new ActionError("invalid_date");
  checkOdometer(input.odometer);
  // «Авто сломалось» — это ремонт И вывод машины из работы. Второе — право автопарка:
  // без него ремонт заводился, а машина молча оставалась «в работе» (F-R1, 27.09).
  // Отказываем ДО записи, чтобы не было половины действия.
  if (input.breakdown && !canEditModule(session, "fleet")) throw new ActionError("breakdownNeedsFleet");

  let repairId = input.id ?? "";
  // Прежнее состояние — ДО записи: иначе переход «не готов → готов» не виден.
  const before = repairId ? await readRepairPoint(supabase, orgId, repairId) : null;
  const vehicleId = before?.vehicle_id ?? input.vehicleId;
  if (repairId) {
    // Точку двигаем ДО записи статуса (разбор стыков 15.09): если сдвиг сорвётся,
    // ремонт остаётся в прежнем состоянии, и повторное сохранение увидит переход.
    await syncRepairServicePoint(supabase, orgId, companyOf(session), before, {
      id: repairId,
      vehicle_id: vehicleId,
      status: input.status,
      service_item_id:
        input.serviceItemId !== undefined ? input.serviceItemId : (before?.service_item_id ?? null),
      odometer: input.odometer !== undefined ? input.odometer : (before?.odometer ?? null),
      occurred_on: input.occurredOn ?? before?.occurred_on ?? todayIn(session.organization!.timezone),
      service_point_before: before?.service_point_before ?? null,
    });
    const { error } = await supabase
      .from("repairs")
      .update({
        description: input.description,
        severity: input.severity,
        status: input.status,
        is_service: input.isService,
        ...(input.serviceItemId !== undefined ? { service_item_id: input.serviceItemId } : {}),
        ...(input.odometer !== undefined ? { odometer: input.odometer } : {}),
        ...(input.occurredOn !== undefined ? { occurred_on: input.occurredOn } : {}),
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
        occurred_on: input.occurredOn ?? todayIn(session.organization!.timezone),
        odometer: input.odometer ?? null,
        severity: input.severity,
        description: input.description,
        service_item_id: input.serviceItemId ?? null,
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

  // Регламент для НОВОГО ремонта: строка уже есть, id известен. Созданный сразу
  // «готовым» ставит точку; у правки это сделано выше, до записи статуса.
  if (!before) {
    await syncRepairServicePoint(supabase, orgId, companyOf(session), null, {
      id: repairId,
      vehicle_id: vehicleId,
      status: input.status,
      service_item_id: input.serviceItemId ?? null,
      odometer: input.odometer ?? null,
      occurred_on: input.occurredOn ?? todayIn(session.organization!.timezone),
      service_point_before: null,
    });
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
        // Язык сохранившего, не русская константа на всех локалях (L7, parts-label.ts).
        name: t(resolveLocale(session.profile?.locale), "repairParts"),
        part_number: "",
        supplier: "",
        cost: input.partsCost,
        install_odometer: null,
      });
    }
  }

  // Согласуем статус машины со стадией ремонта. Точку регламента эти вызовы уже
  // не двигают: состояние в базе совпадает с тем, что мы только что записали.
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
      await setVehicleStatusFromRepair(
        supabase,
        session,
        input.vehicleId,
        v.status,
        "out_of_service",
        "breakdown",
        input.description || "",
      );
    }
  }

  // Снятая галочка «плановое ТО» тоже меняет счётчик, а `completeRepair` в этом
  // случае его не пересчитывает (он смотрит на галочку САМОЙ записи). Зовём сами,
  // если запись была или стала плановым ТО; повтор безопасен — пересчёт идемпотентен.
  if (input.isService || before?.is_service) {
    await syncLastServiceOdometer(supabase, orgId, vehicleId);
  }

  await trackAction(session, "saveRepair", "ok");
  revalidatePath("/maintenance", "layout");
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/fleet");
  revalidatePath("/workshop/service-plan");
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
  const orgId = session.organization!.id;
  // Снимок точки лежит в самой строке ремонта — вернуть точку ДО удаления.
  const before = await readRepairPoint(supabase, orgId, id);
  await syncRepairServicePoint(supabase, orgId, companyOf(session), before, null);
  const { data, error } = await supabase
    .from("repairs")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  // Удалённое ТО больше не считается: счётчик возвращается к предыдущему закрытому, а
  // если закрытых не осталось — сбрасывается в ноль, но только когда в нём стоял пробег
  // именно этой записи (иначе затёрли бы значение из карточки машины).
  await syncLastServiceOdometer(supabase, orgId, before.vehicle_id, before.odometer);
  revalidatePath("/maintenance", "layout");
  revalidatePath(`/fleet/${before.vehicle_id}`);
  revalidatePath("/fleet");
  revalidatePath("/workshop/service-plan");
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
