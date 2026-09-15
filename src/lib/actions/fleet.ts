"use server";

import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule, isAdmin } from "@/lib/auth/session";
import { resolvePostalZone } from "@/lib/fleet/geozone";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { releasedAtFor, syncVehicleAssignment } from "@/lib/fleet/assignment-server";
import { recordVehicleCatalog } from "@/lib/import/catalog";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import type {
  VehicleStatus,
  VehicleType,
  VehicleClass,
  VehicleFuelType,
} from "@/types/database";
import { VEHICLE_STATUSES } from "@/types/database";

async function requireFleetAccess() {
  const session = await getSessionContext();
  // Платформенный админ работает в активной орг без собственного членства — требуем только орг.
  if (!session?.organization) {
    throw new ActionError("Unauthorized");
  }
  if (!canEditModule(session, "fleet")) {
    throw new ActionError("Forbidden");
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
  /** Исполнение: поколение, рестайлинг, кузов. */
  trim?: string | null;
  warranty_expires_at?: string | null;
  warranty_dealer_name?: string | null;
  has_scanner?: boolean;
  has_fire_extinguisher: boolean;
  has_cargo_net: boolean;
  has_blaue_mappe: boolean;
  // Остальной список обхода (147); необязательны, чтобы ассистент и импорт не ломались.
  has_warning_triangle?: boolean;
  has_first_aid_kit?: boolean;
  has_hand_truck?: boolean;
  has_safety_shoes?: boolean;
  has_safety_vest?: boolean;
};

// Один сотрудник не может быть закреплён за двумя активными авто. Возвращает
// fleet_number занятого авто (или null, если свободен). excludeVehicleId — текущее
// редактируемое авто, чтобы его собственное назначение не считалось конфликтом.
// Используется только внутри этого файла (createVehicle) — не экспортируем:
// экспорт из "use server" файла становится публичным action-id без гарда.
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

// Снять сотрудника с текущей машины БЕЗ замены (кнопка «—» на странице сотрудника).
// Без ceremony/подписей — используется и как самостоятельное действие, и как
// обязательный первый шаг перед тем, как отдать занятую машину другому водителю
// (см. replaceDriverVehicle в vehicle-handover-actions.ts, DRIVER_OCCUPIED).
export async function releaseVehicleFromEmployee(
  employeeId: string,
): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: current } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!current) return { ok: true };

  const { error } = await supabase
    .from("vehicles")
    .update({ assigned_employee_id: null })
    .eq("id", current.id)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };
  await syncVehicleAssignment(supabase, orgId, current.id, null, session.userId);

  revalidatePath(`/fleet/${current.id}`);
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

  // Марка и модель к принятому виду: «MB Sprinter» → Mercedes-Benz / Sprinter,
  // иначе логотип не находится, а справочник плодит дубли.
  const mm = normalizeMakeModel(input.make, input.model);
  // new_tour_* — не колонки БД, в insert не попадают; тур — через resolveTourColumns.
  const cols: Partial<VehicleFormInput> = { ...input, make: mm.make, model: mm.model };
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

  if (error) {
    await trackAction(session, "createVehicle", errorResult(error.code));
    return { ok: false, error: error.message };
  }
  // Марка и модель, заведённые руками, тоже пополняют общий справочник —
  // подсказки в шаблоне импорта растут от любого способа ввода.
  await recordVehicleCatalog(supabase, session.organization!.id, [
    { make: mm.make, model: mm.model },
  ]);
  if (input.assigned_employee_id) {
    await syncVehicleAssignment(
      supabase,
      session.organization!.id,
      data.id,
      input.assigned_employee_id,
      session.userId,
    );
  }
  await trackAction(session, "createVehicle", "ok");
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

  // Форма индекс/гео-зону больше не шлёт (живут на туре у водителя) —
  // трогаем колонку только если поле явно пришло (ассистент/импорт).
  let geoZone = input.geo_zone ?? null;
  if (input.postal_code && !geoZone) {
    geoZone = await resolvePostalZone(input.postal_code);
  }
  const geoPatch =
    input.postal_code !== undefined || input.geo_zone !== undefined ? { geo_zone: geoZone } : {};

  // Смена водителя на существующей машине — только через передачу
  // (replaceDriverVehicle в vehicle-handover-actions.ts): осмотр, подписи,
  // одометр. Форма/апдейт машины больше не трогает assigned_employee_id —
  // сервер игнорирует это поле независимо от того, что прислал клиент.
  const cols: Partial<VehicleFormInput> = { ...input };
  if (input.make !== undefined || input.model !== undefined) {
    const mm = normalizeMakeModel(input.make, input.model);
    cols.make = mm.make;
    cols.model = mm.model;
  }
  delete cols.new_tour_number;
  delete cols.tour_id;
  delete cols.gls_tour_number;
  delete cols.assigned_employee_id;
  const tourCols = await resolveTourColumns(supabase, session.organization!.id, input);

  const { error } = await supabase
    .from("vehicles")
    .update({ ...cols, ...tourCols, ...geoPatch })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);

  if (error) return { ok: false, error: error.message };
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

  await trackAction(session, "recordOdometer", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
}

// Ручная смена статуса из меню «⋯» карточки (решение владельца 14.09.2026).
// Поломка и ремонт идут своими путями (reportBreakdown, saveRepair) и создают
// запись ремонта; здесь только статус и событие в истории — без ремонта.
export async function setVehicleStatus(input: { vehicleId: string; status: VehicleStatus; comment?: string }) {
  const session = await requireFleetAccess();
  if (!VEHICLE_STATUSES.includes(input.status)) throw new ActionError("invalid_kind");
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("status")
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (!vehicle) throw new ActionError("notFound");
  const previous = vehicle.status as VehicleStatus;
  const comment = input.comment?.trim() ?? "";
  // Тот же статус без комментария — нечего писать: история не должна
  // засоряться пустыми «at_base → at_base».
  if (previous === input.status && !comment) return;

  const { error } = await supabase
    .from("vehicles")
    .update({ status: input.status })
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  const { error: eventError } = await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    previous_status: previous,
    new_status: input.status,
    event_type: "manual",
    actor_id: session.userId,
    comment,
  });
  if (eventError) throw new Error(eventError.message);

  await trackAction(session, "setVehicleStatus", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath(`/fleet/${input.vehicleId}/history`);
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

  const { data: removed, error } = await supabase
    .from("vehicles")
    .delete()
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .select("id");
  // Гард смотрит `isAdmin`, политика — `current_user_is_org_admin`. Пока это
  // одно множество, но если разойдутся — без проверки действие вернёт «ok»,
  // а машина останется в архиве.
  if (!error && !removed?.length) return { ok: false, error: "forbidden" };
  if (error) {
    // База не даёт удалить машину с подписанными актами и протоколами (097):
    // это доказательная база на десять лет. Переводим сырую ошибку внешнего
    // ключа в понятный ответ — «архивируй, а не удаляй».
    const blocked = /foreign key|violates|verletzt/i.test(error.message);
    return { ok: false, error: blocked ? "vehicleHasSignedDocs" : error.message };
  }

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

  if (!vehicle) throw new ActionError("notFound");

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
    const { data: open } = await supabase
      .from("vehicle_assignments")
      .select("id, assigned_at")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .is("released_at", null)
      .order("assigned_at", { ascending: false })
      .limit(1);
    if (open?.[0]) {
      // Часы сервера могут отставать от now() строки — released_at не должен
      // уйти раньше assigned_at, иначе страж update (150) отклонит закрытие,
      // а машина уйдёт в архив с висящей открытой строкой истории.
      const { data: closed, error: closeError } = await supabase
        .from("vehicle_assignments")
        .update({ released_at: releasedAtFor(open[0].assigned_at) })
        .eq("id", open[0].id)
        .select("id");
      if (closeError || !closed?.length) {
        throw new ActionError("error");
      }
    }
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

  await trackAction(session, "archiveVehicle", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
  return replacementId as string | null;
}

// Авто сломалось: меняем статус (НЕ архивируем — остаётся в парке) и пишем событие.
// Пересадка водителя на замену больше НЕ делается здесь — это отдельный обязательный
// шаг через экран передачи (replaceDriverVehicle, reason='archive_replacement'),
// который UI (BreakdownDialog) открывает сразу после этого действия.
export async function reportBreakdown(input: {
  vehicleId: string;
  targetStatus: "out_of_service" | "in_maintenance";
  reason?: "breakdown" | "accident" | "scheduled";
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
  if (!vehicle) throw new ActionError("notFound");

  // 1. Сменить статус.
  await supabase
    .from("vehicles")
    .update({ status: input.targetStatus })
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId);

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
    occurred_on: todayIn(session.organization!.timezone),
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

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/maintenance");
}

export async function markNotificationRead(notificationId: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Unauthorized");

  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("organization_id", session.organization.id);

  revalidatePath("/fleet");
}
