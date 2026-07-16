"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule, isAdmin } from "@/lib/auth/session";
import { resolvePostalZone } from "@/lib/fleet/geozone";
import { findOrCreateTour } from "@/lib/tours/resolve";
import type {
  VehicleStatus,
  VehicleType,
  VehicleClass,
  VehicleFuelType,
} from "@/types/database";

async function requireFleetAccess() {
  const session = await getSessionContext();
  // Платформенный админ работает в активной орг без собственного членства — требуем только орг.
  if (!session?.organization) {
    throw new Error("Unauthorized");
  }
  if (!canEditModule(session, "fleet")) {
    throw new Error("Forbidden");
  }
  return session;
}

// fleet_number намеренно отсутствует: номер в парке выдаёт БД автоматически
// (триггер assign_fleet_number, миграция 063) и вручную не меняется.
export type VehicleFormInput = {
  plate_number: string;
  vehicle_type: VehicleType;
  vehicle_class: VehicleClass;
  make: string;
  model: string;
  year?: number | null;
  vin?: string | null;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  status: VehicleStatus;
  fuel_type: VehicleFuelType;
  avg_fuel_consumption?: number | null;
  assigned_employee_id?: string | null;
  /** Выбранный существующий тур; null — снять тур. */
  tour_id?: string | null;
  /** Инлайн-создание тура из формы: номер. Приоритетнее tour_id. */
  new_tour_number?: string | null;
  /** Легаси-текст: путь ассистента/импорта; для него тур создаётся автоматически. */
  gls_tour_number?: string | null;
  postal_code?: string | null;
  geo_zone?: string | null;
  warranty_expires_at?: string | null;
  warranty_dealer_name?: string | null;
  has_scanner: boolean;
  has_fire_extinguisher: boolean;
  has_cargo_net: boolean;
  has_blaue_mappe: boolean;
};

// Один сотрудник не может быть закреплён за двумя активными авто. Возвращает
// fleet_number занятого авто (или null, если свободен). excludeVehicleId — текущее
// редактируемое авто, чтобы его собственное назначение не считалось конфликтом.
async function findDriverConflict(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
  excludeVehicleId?: string,
): Promise<string | null> {
  let q = supabase
    .from("vehicles")
    .select("fleet_number")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false);
  if (excludeVehicleId) q = q.neq("id", excludeVehicleId);
  const { data } = await q.limit(1).maybeSingle();
  return (data?.fleet_number as string) ?? null;
}

// Тур пишем в ОБА поля (dual-write): структурный tour_id и легаси-текст
// gls_tour_number — списки/CSV/Vision пока читают текст (снос — по ROADMAP).
// Возвращает патч колонок; {} — форма тур не трогала. new_tour_number и
// gls_tour_number создают недостающий тур автоматически (find-or-create).
async function resolveTourColumns(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  input: VehicleFormInput,
): Promise<{ tour_id: string | null; gls_tour_number: string | null } | Record<string, never>> {
  const newNumber = input.new_tour_number?.trim();
  if (newNumber) {
    const tour = await findOrCreateTour(supabase, orgId, newNumber);
    if (tour) return { tour_id: tour.id, gls_tour_number: tour.tour_number };
    return { tour_id: null, gls_tour_number: newNumber };
  }
  if (input.tour_id !== undefined) {
    if (!input.tour_id) return { tour_id: null, gls_tour_number: null };
    const { data } = await supabase
      .from("tours")
      .select("id, tour_number")
      .eq("id", input.tour_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    return data
      ? { tour_id: data.id, gls_tour_number: data.tour_number }
      : { tour_id: null, gls_tour_number: null };
  }
  if (input.gls_tour_number !== undefined) {
    if (!input.gls_tour_number?.trim()) return { tour_id: null, gls_tour_number: null };
    const tour = await findOrCreateTour(supabase, orgId, input.gls_tour_number);
    return tour
      ? { tour_id: tour.id, gls_tour_number: tour.tour_number }
      : { tour_id: null, gls_tour_number: input.gls_tour_number.trim() };
  }
  return {};
}

// Ведёт историю назначений водителя (vehicle_assignments): при смене водителя
// закрывает текущую открытую запись (released_at) и открывает новую. Это и есть
// основа «кто был за рулём в дату X» — поэтому вызывается на каждом пути смены.
async function syncVehicleAssignment(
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

// Назначение машины со страницы сотрудника — зеркало выбора водителя в форме авто.
// Пишет в то же поле vehicles.assigned_employee_id, поэтому обе стороны всегда
// синхронны; история фиксируется в vehicle_assignments как обычно.
export async function assignVehicleToEmployee(
  employeeId: string,
  vehicleId: string | null,
): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: employee } = await supabase
    .from("employees")
    .select("id")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!employee) return { ok: false, error: "employee_not_found" };

  const { data: current } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();

  if (current?.id === vehicleId) return { ok: true };

  // снять сотрудника с текущей машины
  if (current) {
    const { error } = await supabase
      .from("vehicles")
      .update({ assigned_employee_id: null })
      .eq("id", current.id)
      .eq("organization_id", orgId);
    if (error) return { ok: false, error: error.message };
    await syncVehicleAssignment(supabase, orgId, current.id, null, session.userId);
  }

  // посадить на новую (если она была занята другим — тот снимается, история закроется)
  if (vehicleId) {
    const { data: vehicle } = await supabase
      .from("vehicles")
      .select("id, is_archived")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!vehicle || vehicle.is_archived) return { ok: false, error: "vehicle_not_found" };
    const { error } = await supabase
      .from("vehicles")
      .update({ assigned_employee_id: employeeId })
      .eq("id", vehicleId)
      .eq("organization_id", orgId);
    if (error) return { ok: false, error: error.message };
    await syncVehicleAssignment(supabase, orgId, vehicleId, employeeId, session.userId);
    revalidatePath(`/fleet/${vehicleId}`);
  }
  if (current) revalidatePath(`/fleet/${current.id}`);
  revalidatePath("/fleet");
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/employees");
  return { ok: true };
}

export async function createVehicle(
  input: VehicleFormInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const supabase = await createClient();

  if (input.assigned_employee_id) {
    const occ = await findDriverConflict(supabase, session.organization!.id, input.assigned_employee_id);
    if (occ) return { ok: false, error: `DRIVER_OCCUPIED::${occ}` };
  }

  let geoZone = input.geo_zone ?? null;
  if (input.postal_code && !geoZone) {
    geoZone = await resolvePostalZone(input.postal_code);
  }

  // new_tour_* — не колонки БД, в insert не попадают; тур — через resolveTourColumns.
  const cols: Partial<VehicleFormInput> = { ...input };
  delete cols.new_tour_number;
  delete cols.tour_id;
  delete cols.gls_tour_number;
  const tourCols = await resolveTourColumns(supabase, session.organization!.id, input);

  const { data, error } = await supabase
    .from("vehicles")
    .insert({
      organization_id: session.organization!.id,
      ...cols,
      ...tourCols,
      geo_zone: geoZone,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message };
  if (input.assigned_employee_id) {
    await syncVehicleAssignment(
      supabase,
      session.organization!.id,
      data.id,
      input.assigned_employee_id,
      session.userId,
    );
  }
  revalidatePath("/fleet");
  return { ok: true, id: data.id };
}

export async function updateVehicle(
  id: string,
  input: VehicleFormInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const supabase = await createClient();

  if (input.assigned_employee_id) {
    const occ = await findDriverConflict(supabase, session.organization!.id, input.assigned_employee_id, id);
    if (occ) return { ok: false, error: `DRIVER_OCCUPIED::${occ}` };
  }

  // Форма индекс/гео-зону больше не шлёт (живут на туре у водителя) —
  // трогаем колонку только если поле явно пришло (ассистент/импорт).
  let geoZone = input.geo_zone ?? null;
  if (input.postal_code && !geoZone) {
    geoZone = await resolvePostalZone(input.postal_code);
  }
  const geoPatch =
    input.postal_code !== undefined || input.geo_zone !== undefined ? { geo_zone: geoZone } : {};

  const cols: Partial<VehicleFormInput> = { ...input };
  delete cols.new_tour_number;
  delete cols.tour_id;
  delete cols.gls_tour_number;
  const tourCols = await resolveTourColumns(supabase, session.organization!.id, input);

  const { error } = await supabase
    .from("vehicles")
    .update({ ...cols, ...tourCols, ...geoPatch })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);

  if (error) return { ok: false, error: error.message };
  // input.assigned_employee_id может быть undefined, если форма не трогала водителя —
  // тогда историю не меняем. Меняем только когда поле явно присутствует.
  if (input.assigned_employee_id !== undefined) {
    await syncVehicleAssignment(
      supabase,
      session.organization!.id,
      id,
      input.assigned_employee_id,
      session.userId,
    );
  }
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${id}`);
  return { ok: true, id };
}

export async function recordOdometer(
  vehicleId: string,
  odometer: number,
  comment = "",
) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error: entryError } = await supabase
    .from("vehicle_odometer_entries")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      odometer,
      recorded_by: session.userId,
      comment,
    });

  if (entryError) throw new Error(entryError.message);

  const { error: vehicleError } = await supabase
    .from("vehicles")
    .update({ current_odometer: odometer })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);

  if (vehicleError) throw new Error(vehicleError.message);

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
}

// Вернуть выведенную машину обратно в парк (из архива).
export async function restoreVehicle(vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("vehicles")
    .update({
      is_archived: false,
      archived_at: null,
      status: "at_base",
      replacement_suggested_vehicle_id: null,
    })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: vehicleId,
    previous_status: null,
    new_status: "at_base",
    event_type: "restored",
    actor_id: session.userId,
    comment: "",
  });

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
}

// Безвозвратное удаление машины ИЗ АРХИВА. Только админ организации; активную
// машину удалить нельзя (сначала архив). Каскадом уходят все связанные записи
// (топливо, одометр, осмотры/метки, назначения, документы) — действие
// необратимо, UI обязан показать явное предупреждение.
export async function deleteVehiclePermanently(
  vehicleId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFleetAccess();
  if (!isAdmin(session)) return { ok: false, error: "forbidden" };
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, is_archived")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { ok: false, error: "vehicle_not_found" };
  if (!vehicle.is_archived) return { ok: false, error: "not_archived" };

  const { error } = await supabase
    .from("vehicles")
    .delete()
    .eq("id", vehicleId)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/fleet");
  return { ok: true };
}

export async function archiveVehicle(vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("assigned_employee_id, fleet_number")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();

  if (!vehicle) throw new Error("Vehicle not found");

  const { data: replacementId } = await supabase.rpc(
    "suggest_replacement_vehicle",
    { p_vehicle_id: vehicleId },
  );

  const { error } = await supabase
    .from("vehicles")
    .update({
      is_archived: true,
      archived_at: new Date().toISOString(),
      status: "out_of_service",
      replacement_suggested_vehicle_id: replacementId,
    })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);

  if (vehicle.assigned_employee_id) {
    await supabase
      .from("vehicle_assignments")
      .update({ released_at: new Date().toISOString() })
      .eq("vehicle_id", vehicleId)
      .is("released_at", null);
  }

  await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: vehicleId,
    previous_status: null,
    new_status: "out_of_service",
    event_type: "archived",
    actor_id: session.userId,
    // Событие узнаётся по event_type; текст истории локализуется при показе
    // (см. lib/fleet/history.ts). Служебную английскую строку не пишем.
    comment: null,
  });

  if (replacementId) {
    await supabase.from("notifications").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      kind: "replacement_suggested",
      title: `Replacement suggested for ${vehicle.fleet_number}`,
      body: "A replacement vehicle is available. Confirm to assign the driver.",
    });
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
  return replacementId as string | null;
}

// Авто сломалось: меняем статус (НЕ архивируем — остаётся в парке), пишем событие
// и, если выбрана замена и был водитель, перевешиваем водителя на свободное авто.
// Важно: сломанное авто остаётся неархивным, поэтому водителя СНАЧАЛА снимаем с него,
// и только потом ставим на замену — иначе сработает уникальный индекс (один водитель =
// одно активное авто, миграция 025).
export async function reportBreakdown(input: {
  vehicleId: string;
  targetStatus: "out_of_service" | "in_maintenance";
  reason?: "breakdown" | "accident" | "scheduled";
  replacementVehicleId?: string | null;
  comment?: string;
  startNow?: boolean; // создать ремонт сразу «В процессе», минуя «Запланирован»
}) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("assigned_employee_id, fleet_number")
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (!vehicle) throw new Error("Vehicle not found");

  const driverId = vehicle.assigned_employee_id as string | null;
  const willReassign = Boolean(input.replacementVehicleId && driverId);

  // 1. Снять водителя со сломанного авто (если будет замена) + сменить статус.
  await supabase
    .from("vehicles")
    .update({
      status: input.targetStatus,
      assigned_employee_id: willReassign ? null : driverId,
    })
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId);

  if (willReassign) {
    await supabase
      .from("vehicle_assignments")
      .update({ released_at: new Date().toISOString() })
      .eq("vehicle_id", input.vehicleId)
      .is("released_at", null);
  }

  // 2. Событие статуса (append-only).
  const reason = input.reason ?? "breakdown";
  await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    previous_status: null,
    new_status: input.targetStatus,
    event_type: reason, // 'breakdown' | 'accident' — для истории и иконки
    actor_id: session.userId,
    comment: input.comment ?? "",
  });

  // 2b. Создаём запись ремонта — чтобы авто сразу появилось во вкладке «Ремонты»
  // (единая система). Открытая, major; описание из комментария или дефолт.
  // RLS ремонтов требует права maintenance: у fleet-редактора без него запись
  // не создастся — поломку не валим, но фиксируем в логе (иначе теряется молча).
  const { error: repairError } = await supabase.from("repairs").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    occurred_on: new Date().toISOString().slice(0, 10),
    severity: "major",
    description:
      input.comment?.trim() ||
      (reason === "accident"
        ? "ДТП / Accident"
        : reason === "scheduled"
          ? "Плановый ремонт / Scheduled"
          : "Поломка / Breakdown"),
    is_external: false,
    service_name: "",
    under_warranty: false,
    status: input.startNow ? "in_progress" : "open",
    labor_cost: 0,
    invoice_number: "",
    comment: "",
    recorded_by: session.userId,
  });
  if (repairError) {
    console.error("[reportBreakdown] repair record failed:", repairError.message);
  }

  // 3. Назначить водителя на замену (теперь сломанное авто уже без водителя).
  if (willReassign && input.replacementVehicleId) {
    await supabase
      .from("vehicles")
      .update({ assigned_employee_id: driverId, status: "active" })
      .eq("id", input.replacementVehicleId)
      .eq("organization_id", orgId);
    await supabase.from("vehicle_assignments").insert({
      organization_id: orgId,
      vehicle_id: input.replacementVehicleId,
      employee_id: driverId,
      assigned_by: session.userId,
      comment: `Replacement after breakdown of ${vehicle.fleet_number}`,
    });
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/maintenance");
}

export async function confirmReplacement(
  archivedVehicleId: string,
  replacementVehicleId: string,
) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: archived } = await supabase
    .from("vehicles")
    .select("assigned_employee_id, fleet_number")
    .eq("id", archivedVehicleId)
    .eq("organization_id", orgId)
    .single();

  const driverId = archived?.assigned_employee_id;
  if (!driverId) throw new Error("No driver to reassign");

  const { error: assignError } = await supabase
    .from("vehicles")
    .update({
      assigned_employee_id: driverId,
      status: "active",
    })
    .eq("id", replacementVehicleId)
    .eq("organization_id", orgId);

  if (assignError) throw new Error(assignError.message);

  await supabase.from("vehicle_assignments").insert({
    organization_id: orgId,
    vehicle_id: replacementVehicleId,
    employee_id: driverId,
    assigned_by: session.userId,
    comment: `Replacement for archived vehicle ${archivedVehicleId}`,
  });

  await supabase
    .from("vehicles")
    .update({
      replacement_suggested_vehicle_id: null,
      assigned_employee_id: null,
    })
    .eq("id", archivedVehicleId)
    .eq("organization_id", orgId);

  revalidatePath("/fleet");
}

export async function markNotificationRead(notificationId: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new Error("Unauthorized");

  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("organization_id", session.organization.id);

  revalidatePath("/fleet");
}
