"use server";

import { todayIn } from "@/lib/i18n/datetime";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule, isAdmin, refuseEdit } from "@/lib/auth/session";
import { resolvePostalZone } from "@/lib/fleet/geozone";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { followVehicleAssignment } from "@/lib/fleet/assignment-server";
import { insertOdometerPoint, insertOdometerPointWithId, needsOdometerPoint } from "@/lib/fleet/odometer-point";
import { odometerRefusal } from "@/lib/fleet/odometer-rules";
import { writeOdometerTrace } from "@/lib/fleet/odometer-trace-server";
import { prefillDecision } from "@/lib/telematics/odometer-prefill";
import { verifySnapshot } from "@/lib/telematics/odometer-snapshot";
import { keepDriverOnArchive, restoreDriverDecision } from "@/lib/fleet/archive-rules";
import { recordVehicleCatalog } from "@/lib/import/catalog";
import { explainDbError } from "./explain-error";
import { getVehicleOpenRepairs } from "@/lib/maintenance/query";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { syncTankLiters, tankSyncLanded } from "@/lib/telematics/kepgeo-tank-sync";
import { tankRefusal } from "@/lib/telematics/tank-range";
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
    throw refuseEdit(session);
  }
  return session;
}

// fleet_number намеренно отсутствует: номер в парке выдаёт БД автоматически
// (триггер assign_fleet_number, миграция 063) и вручную не меняется.
/**
 * Колонки, которые форма машины не задаёт никогда. Тип `VehicleFormInput` — обещание
 * только для компилятора: серверное действие зовётся по сети с любым объектом, и без
 * этого списка лишний ключ (`organization_id`, `is_archived`) уехал бы в запрос как
 * есть (проверка безопасности 12.11). Архив — только через archiveVehicle: он пишет
 * событие в историю машины.
 */
const SERVER_OWNED_VEHICLE_KEYS = ["id", "organization_id", "is_archived", "archived_at", "created_at", "updated_at"] as const;

function dropServerOwnedVehicleKeys(cols: object): void {
  for (const key of SERVER_OWNED_VEHICLE_KEYS) delete (cols as Record<string, unknown>)[key];
}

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
  /** Норма расхода: форма машины её больше не шлёт (№786, 11.12); ключа нет — колонка не трогается. */
  avg_fuel_consumption?: number | null;
  /**
   * Объём топливного бака, л. `undefined` — «не трогать» (у электро форма ключ не
   * шлёт: «бак» у него — батарея, и скрытое поле не должно стирать объём);
   * `null` — стёрли. Уезжает в KEPgeo (`syncTankLiters`).
   */
  tank_liters?: number | null;
  /** Ёмкости и нормы по продуктам (157) — электро и AdBlue меряются не дизелем. */
  adblue_tank_liters?: number | null;
  battery_kwh?: number | null;
  avg_kwh_consumption?: number | null;
  avg_adblue_consumption?: number | null;
  assigned_employee_id?: string | null;
  /** Выбранный существующий тур; null — снять тур. */
  tour_id?: string | null;
  /** Инлайн-создание тура из формы: номер. Приоритетнее tour_id. */
  new_tour_number?: string | null;
  /** Легаси-текст: путь ассистента/импорта; для него тур создаётся автоматически. */
  client_tour_number?: string | null;
  postal_code?: string | null;
  geo_zone?: string | null;
  /** Исполнение: поколение, рестайлинг, кузов. */
  trim?: string | null;
  warranty_expires_at?: string | null;
  warranty_dealer_name?: string | null;
  has_scanner?: boolean;
  // Оснащение: форма машины его больше не шлёт (11.12, видно по обходу); пишут
  // только ассистент и импорт. Ключа нет — колонка не трогается.
  has_fire_extinguisher?: boolean;
  has_cargo_net?: boolean;
  has_blaue_mappe?: boolean;
  has_warning_triangle?: boolean;
  has_first_aid_kit?: boolean;
  has_hand_truck?: boolean;
  has_safety_shoes?: boolean;
  has_safety_vest?: boolean;
  /** Marktzugang (210): полная масса, кг; дата «в парке с»; владение; на KEP. */
  gross_weight_kg?: number | null;
  in_fleet_since?: string | null;
  ownership?: "own" | "leasing" | "rent" | null;
  used_for_kep?: boolean;
};

// Один сотрудник не может быть закреплён за двумя активными авто. Возвращает
// Занятое авто — id и госномер (или null, если свободен): госномер идёт в код отказа
// DRIVER_OCCUPIED::<госномер>, который форма показывает человеку (23.10). excludeVehicleId — текущее
// редактируемое авто, чтобы его собственное назначение не считалось конфликтом.
// Используется только внутри этого файла (createVehicle) — не экспортируем:
// экспорт из "use server" файла становится публичным action-id без гарда.
async function findDriverConflict(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
  excludeVehicleId?: string,
): Promise<{ id: string; plate_number: string } | null> {
  let q = supabase
    .from("vehicles")
    .select("id, plate_number")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false);
  if (excludeVehicleId) q = q.neq("id", excludeVehicleId);
  const { data } = await q.limit(1).maybeSingle();
  return data ? { id: data.id as string, plate_number: data.plate_number as string } : null;
}

/** Текущий пробег машины (производная от журнала, триггер 157); null — машины нет. */
async function currentOdometerOf(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  vehicleId: string,
): Promise<number | null> {
  const { data } = await supabase
    .from("vehicles")
    .select("current_odometer")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) throw new ActionError("notFound");
  return (data.current_odometer as number | null) ?? null;
}

// Тур пишем в ОБА поля (dual-write): структурный tour_id и легаси-текст
// client_tour_number — списки/CSV/Vision пока читают текст (снос — по ROADMAP).
// Возвращает патч колонок; {} — форма тур не трогала. new_tour_number и
// client_tour_number создают недостающий тур автоматически (find-or-create).
async function resolveTourColumns(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  input: VehicleFormInput,
): Promise<{ tour_id: string | null; client_tour_number: string | null } | Record<string, never>> {
  const newNumber = input.new_tour_number?.trim();
  if (newNumber) {
    const tour = await findOrCreateTour(supabase, orgId, newNumber);
    if (tour) return { tour_id: tour.id, client_tour_number: tour.tour_number };
    return { tour_id: null, client_tour_number: newNumber };
  }
  if (input.tour_id !== undefined) {
    if (!input.tour_id) return { tour_id: null, client_tour_number: null };
    const { data } = await supabase
      .from("tours")
      .select("id, tour_number")
      .eq("id", input.tour_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    return data
      ? { tour_id: data.id, client_tour_number: data.tour_number }
      : { tour_id: null, client_tour_number: null };
  }
  if (input.client_tour_number !== undefined) {
    if (!input.client_tour_number?.trim()) return { tour_id: null, client_tour_number: null };
    const tour = await findOrCreateTour(supabase, orgId, input.client_tour_number);
    return tour
      ? { tour_id: tour.id, client_tour_number: tour.tour_number }
      : { tour_id: null, client_tour_number: input.client_tour_number.trim() };
  }
  return {};
}

// Снять сотрудника с машины голой правкой — закрыто (решение владельца 16.10).
//
// Раньше карточка сотрудника снимала машину выбором «—» в списке: без пробега,
// фото и подписи, и машина «уходила» от человека без единого акта — дыра в
// учёте («кто был за рулём», повреждения при сдаче). Теперь забрать машину или
// поменять её можно только актом: «Забрать авто» (/fleet/handover?mode=return,
// handOverVehicle) или «Замена» (/fleet/replace, replaceDriverVehicle).
//
// Экшен оставлен, а не удалён: id server action стабилен между сборками, и
// открытая со вчера вкладка со старым списком дойдёт сюда — ей отвечаем кодом с
// объяснением, а не снимаем машину. Закрепления нет — снимать нечего, ok.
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

  const { data: current, error } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();
  if (error) return { ok: false, error: explainDbError(error) };
  if (!current) return { ok: true };
  return { ok: false, error: "vehicleReleaseViaHandover" };
}

/**
 * После того как объём бака или топливо машины изменились: дослать объём в
 * KEPgeo и пересчитать открытые периоды аудита топлива (A2 и A8 читают объём).
 * Оба шага — «выстрелил и забыл»: машина уже сохранена, и их провал её не
 * отменяет. Возвращает, дошёл ли объём до KEPgeo, — форма скажет, если нет.
 */
async function afterTankChange(
  session: { userId: string; email?: string | null; organization: { id: string; timezone: string } | null },
  vehicleId: string,
): Promise<boolean> {
  const org = session.organization!;
  const outcome = await syncTankLiters(org.id, {
    vehicleId,
    actor: { userId: session.userId, email: session.email ?? "" },
  });
  await recomputeFindingsQuietly(org.id, org.timezone, "fleet: tank", {
    halves: currentAndPreviousHalves(todayIn(org.timezone)),
  });
  return tankSyncLanded(outcome);
}

export async function createVehicle(
  input: VehicleFormInput,
): Promise<{ ok: boolean; id?: string; error?: string; tankPending?: boolean }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const supabase = await createClient();

  if (input.assigned_employee_id) {
    const occ = await findDriverConflict(supabase, session.organization!.id, input.assigned_employee_id);
    if (occ) return { ok: false, error: `DRIVER_OCCUPIED::${occ.plate_number}` };
  }
  // Потолок показания — ДО вставки: иначе машина заводится, а точка отказывает, и
  // человек видит «не сохранено» у уже созданной машины.
  if (needsOdometerPoint(input.current_odometer)) {
    const refusal = odometerRefusal(input.current_odometer, null);
    if (refusal) return { ok: false, error: refusal };
  }
  // Границы объёма бака — против опечаток («7» вместо «70»): отказ до вставки.
  const tankError = tankRefusal(input.tank_liters, input.vehicle_class);
  if (tankError) return { ok: false, error: tankError };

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
  delete cols.client_tour_number;
  dropServerOwnedVehicleKeys(cols);
  // Закреплённый сотрудник — только из своей организации: внешнего ключа с проверкой
  // арендатора у этой колонки нет, а действие зовётся напрямую с любым id.
  if (cols.assigned_employee_id) {
    const { data: own } = await supabase
      .from("employees")
      .select("id")
      .eq("id", cols.assigned_employee_id)
      .eq("organization_id", session.organization!.id)
      .maybeSingle();
    if (!own) return { ok: false, error: "notFound" };
  }
  const tourCols = await resolveTourColumns(supabase, session.organization!.id, input);

  const { data, error } = await supabase
    .from("vehicles")
    .insert({
      ...cols,
      ...tourCols,
      geo_zone: geoZone,
      // Последней: организация всегда из сессии, что бы ни прислал клиент.
      organization_id: session.organization!.id,
    })
    .select("id")
    .single();

  if (error) {
    await trackAction(session, "createVehicle", errorResult(error.code));
    // Сырой текст Postgres наружу не отдаём (L6): ключ словаря с объяснением.
    console.error("[createVehicle]", error.message);
    return { ok: false, error: explainDbError(error) };
  }
  // Марка и модель, заведённые руками, тоже пополняют общий справочник —
  // подсказки в шаблоне импорта растут от любого способа ввода.
  await recordVehicleCatalog(supabase, session.organization!.id, [
    { make: mm.make, model: mm.model },
  ]);
  // Новая машина может прийти с водителем (страж 265 это пускает) — история
  // закреплений догоняет машину.
  if (input.assigned_employee_id) {
    await followVehicleAssignment(supabase, session.organization!.id, data.id, {
      tz: session.organization!.timezone,
    });
  }
  // Пробег из формы заводим точкой журнала. Колонку в insert оставляем: строка
  // новая, живых точек у неё ещё нет, и число совпадёт с тем, что поставит
  // триггер 157. Зато если точка не запишется, километраж не потеряется — а
  // человек об отказе всё равно узнает (ok: false ниже), как о любой другой
  // неудачной записи этого действия.
  if (needsOdometerPoint(input.current_odometer)) {
    const pointError = await insertOdometerPoint(supabase, {
      orgId: session.organization!.id,
      vehicleId: data.id,
      odometer: input.current_odometer,
      recordedBy: session.userId,
      source: "manual",
    });
    if (pointError) {
      await trackAction(session, "createVehicle", errorResult("odometer_point"));
      console.error("[createVehicle] odometer point:", pointError);
      return { ok: false, id: data.id, error: pointError === "odoBadReading" ? pointError : "errSaveFailed" };
    }
  }
  await trackAction(session, "createVehicle", "ok");
  revalidatePath("/fleet");
  // У новой машины трекера обычно ещё нет — тогда слать некуда, и это не «не дошло».
  const tankPending = input.tank_liters != null && !(await afterTankChange(session, data.id));
  return { ok: true, id: data.id, tankPending };
}

export async function updateVehicle(
  id: string,
  input: VehicleFormInput,
): Promise<{ ok: boolean; id?: string; error?: string; tankPending?: boolean }> {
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
  delete cols.client_tour_number;
  delete cols.assigned_employee_id;
  dropServerOwnedVehicleKeys(cols);
  // Статус из формы не пишем (находка M5, 27.09): голая правка колонки проходила мимо
  // журнала `vehicle_status_events`, и история машины не знала, кто и когда вывел её
  // из работы. Статус меняется только через «⋯ → Изменить статус» (setVehicleStatus).
  delete cols.status;
  // Пробег колонкой отсюда больше не пишется: `current_odometer` — производная
  // от журнала (триггер 157). Голая правка колонки была невидима истории машины,
  // обходу одометра и расчёту расхода, а первое же аннулирование чужой точки
  // этой машины стирало её пересчётом по живым точкам.
  delete cols.current_odometer;
  const tourCols = await resolveTourColumns(supabase, session.organization!.id, input);

  // Точку пишем ДО остальных колонок: отказ на ней не оставит машину наполовину
  // сохранённой — человек повторит отправку формы целиком.
  const { data: before } = await supabase
    .from("vehicles")
    .select("current_odometer, tank_liters, fuel_type, vehicle_class")
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  if (!before) return { ok: false, error: "notFound" };
  // Объём бака проверяем, только когда его меняют: старое значение из импорта
  // вне границ не должно мешать сохранить другую правку этой машины.
  const tankBefore = (before.tank_liters as number | null) ?? null;
  const tankChanged = input.tank_liters !== undefined && input.tank_liters !== tankBefore;
  if (tankChanged) {
    const tankError = tankRefusal(input.tank_liters, input.vehicle_class ?? (before.vehicle_class as string | null));
    if (tankError) return { ok: false, error: tankError };
  }
  // Смена топлива тоже меняет то, что знает KEPgeo: электромобилю объём не шлём.
  const fuelChanged = input.fuel_type !== undefined && input.fuel_type !== before.fuel_type;
  if (needsOdometerPoint(input.current_odometer, (before?.current_odometer as number | undefined) ?? null)) {
    // Правка вниз — не новая точка (триггер счётчик не опустит), а аннулирование
    // ошибочной на карточке обхода; форма покажет туда ссылку.
    const refusal = odometerRefusal(input.current_odometer, (before.current_odometer as number | null) ?? null);
    if (refusal) return { ok: false, error: refusal };
    const pointError = await insertOdometerPoint(supabase, {
      orgId: session.organization!.id,
      vehicleId: id,
      odometer: input.current_odometer,
      recordedBy: session.userId,
      source: "manual",
    });
    if (pointError) {
      console.error("[updateVehicle] odometer point:", pointError);
      return { ok: false, error: pointError === "odoBadReading" ? pointError : "errSaveFailed" };
    }
  }

  const { data: saved, error } = await supabase
    .from("vehicles")
    .update({ ...cols, ...tourCols, ...geoPatch })
    .eq("id", id)
    .eq("organization_id", session.organization!.id)
    .select("id");

  if (error) {
    console.error("[updateVehicle]", error.message);
    return { ok: false, error: explainDbError(error) };
  }
  // Ноль строк без ошибки — отказ политики, а не «сохранено».
  if (!saved?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${id}`);
  const tankPending = (tankChanged || fuelChanged) && !(await afterTankChange(session, id));
  return { ok: true, id, tankPending };
}

/**
 * ПРИЗНАК «ЧИСЛО С ТРЕКЕРА» СЧИТАЕТ СЕРВЕР, А НЕ ФОРМА. Экран «Внести пробег» — серверная
 * форма без клиентского кода: правку подставленного числа в браузере не отследить, и флажок
 * `filled` от неё был бы выдуманным. Поэтому форма присылает только подписанный токен
 * снимка, а здесь: `filled = decision === "fill" && odometer === снимок.km`, где снимок —
 * то, что подтвердила подпись (`verifySnapshot`), а решение — по счётчику машины сейчас
 * (`prefillDecision`). Подставленное и не тронутое число совпадёт со снимком — «с трекера»;
 * исправленное руками — нет, источник «вручную». Отказ (`odoBelowCurrent`) следа не оставляет.
 */
export async function recordOdometer(
  vehicleId: string,
  odometer: number,
  comment = "",
  tracker?: { token: string },
) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // `update vehicles.current_odometer` отсюда убран: счётчик поднимает триггер
  // 157 по живым точкам, и только вверх. Ручная правка спорила с ним — вводом
  // за прошлый месяц она тянула пробег назад, и `km_until_service` вместе с
  // напоминанием о ТО прыгали без видимой причины.
  const current = await currentOdometerOf(supabase, orgId, vehicleId);
  const refusal = odometerRefusal(odometer, current);
  if (refusal) throw new ActionError(refusal);
  const { error: pointError, id: pointId } = await insertOdometerPointWithId(supabase, {
    orgId,
    vehicleId,
    odometer,
    recordedBy: session.userId,
    source: "manual",
    comment,
  });
  // Сырой текст базы наружу не отдаём: код словаря или общий отказ сохранения.
  if (pointError) throw new ActionError(pointError === "odoBadReading" ? pointError : "errSaveFailed");

  if (pointId) {
    const snapshot = verifySnapshot(tracker?.token, vehicleId);
    await writeOdometerTrace({
      orgId,
      vehicleId,
      process: "manual",
      recordId: pointId,
      odometer,
      token: tracker?.token,
      filled: snapshot !== null && prefillDecision(snapshot, current ?? 0) === "fill" && Math.round(odometer) === snapshot.km,
      recordedBy: session.userId,
    });
  }

  await trackAction(session, "recordOdometer", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
}

// Ручная смена статуса из меню «⋯» карточки (решение владельца 14.09.2026).
// Поломка и ремонт идут своими путями (мастерская: createRepair, recordDoneWork) и создают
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

  // Пока у машины есть открытый ремонт, статус держит триггер базы (248, спек § 3.7) и молча
  // приводит любой UPDATE к ремонтному. Отказываем ДО записи: иначе в историю ушёл бы переход,
  // которого не было, а человек увидел бы «готово».
  // Сбой чтения — тоже отказ, но с кодом из словаря: сырой Error в проде показал бы «Ошибка» без причины.
  let held: boolean;
  try {
    held = (await getVehicleOpenRepairs(input.vehicleId)).length > 0;
  } catch (e) {
    console.error("[setVehicleStatus] open repairs:", e instanceof Error ? e.message : e);
    throw new ActionError("errSaveFailed");
  }
  if (held) throw new ActionError("vehicle_status_held_by_repair");

  const { data: written, error } = await supabase
    .from("vehicles")
    .update({ status: input.status })
    .eq("id", input.vehicleId)
    .eq("organization_id", orgId)
    .select("status");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — отказ политики. Статус, отличный от запрошенного, — ремонт завёлся
  // между проверкой и записью (гонка): триггер оставил свой. Ни там, ни там события не пишем.
  if (!written?.length) throw new ActionError("errNoRightsHere");
  if (written[0].status !== input.status) throw new ActionError("vehicle_status_held_by_repair");

  const { error: eventError } = await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    previous_status: previous,
    new_status: input.status,
    event_type: "manual",
    actor_id: session.userId,
    comment,
  });
  if (eventError) throw new ActionError(explainDbError(eventError));

  // Правило «заправка, когда машина не на ходу» (A7) читает статусы: после смены статуса
  // находки текущей и прошлой половины пересчитываются — и в соседних локациях компании,
  // если выписка с заправками этой машины лежит там (находка 28.09, стык 201 × автопарк).
  if (previous !== input.status) {
    const tz = session.organization!.timezone;
    await recomputeFindingsQuietly(orgId, tz, "fleet: status", { halves: currentAndPreviousHalves(todayIn(tz)) });
  }

  await trackAction(session, "setVehicleStatus", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath(`/fleet/${input.vehicleId}/history`);
}

// Вернуть выведенную машину обратно в парк (из архива).
//
// Водитель (находка H2, 27.09). Если на архивной машине осталось имя водителя
// (замена не подтверждена, либо машина архивирована до 27.09), просто снять флаг
// архива было нельзя: человек, уже ездящий на другой машине, ронял возврат уникальным
// индексом 025, а свободный молча возвращался за руль без строки в журнале
// закреплений. Теперь решение — `restoreDriverDecision`: свободного и работающего
// возвращаем С открытием строки журнала, остальных снимаем.
export async function restoreVehicle(vehicleId: string): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireFleetAccess();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Forbidden" };
  }
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, is_archived, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { ok: false, error: "notFound" };
  if (!vehicle.is_archived) return { ok: true };

  const driverId = (vehicle.assigned_employee_id as string | null) ?? null;
  let decision: "none" | "keep" | "clear" = "none";
  if (driverId) {
    const [{ data: employee }, busyFleet] = await Promise.all([
      supabase.from("employees").select("is_active").eq("id", driverId).eq("organization_id", orgId).maybeSingle(),
      findDriverConflict(supabase, orgId, driverId, vehicleId),
    ]);
    decision = restoreDriverDecision({
      driverId,
      driverActive: Boolean(employee?.is_active),
      driverBusyElsewhere: busyFleet != null,
    });
  }

  const { data: restored, error } = await supabase
    .from("vehicles")
    .update({
      is_archived: false,
      archived_at: null,
      status: "at_base",
      replacement_suggested_vehicle_id: null,
      ...(decision === "clear" ? { assigned_employee_id: null } : {}),
    })
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .eq("is_archived", true)
    .select("id, status");
  if (error) {
    console.error("[restoreVehicle]", error.message);
    return { ok: false, error: explainDbError(error) };
  }
  if (!restored?.length) return { ok: false, error: "errNoRightsHere" };

  // Водитель вернулся на машину — журнал обязан это знать, иначе «кто был за рулём
  // в дату X» молчал бы до следующей передачи.
  if (decision === "keep" && driverId) {
    try {
      await followVehicleAssignment(supabase, orgId, vehicleId, { tz: session.organization!.timezone });
    } catch (e) {
      return { ok: false, error: e instanceof ActionError ? e.digest : "errVehicleHistory" };
    }
  }

  const { error: eventError } = await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: vehicleId,
    previous_status: null,
    // Возвращённую машину с открытым ремонтом триггер ставит в ремонтный статус (248): пишем
    // тот, что остался в базе, а не тот, что просили.
    new_status: (restored[0].status as VehicleStatus | undefined) ?? "at_base",
    event_type: "restored",
    actor_id: session.userId,
    comment: "",
  });
  if (eventError) console.error("[restoreVehicle] status event:", eventError.message);

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
  if (driverId) revalidatePath(`/employees/${driverId}`);
  return { ok: true };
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
    // Штрафы (162) держат машину тем же внешним ключом, но по своей причине:
    // оплаченный штраф — расход фирмы, и каскад стёр бы его вместе с машиной.
    // Общий текст про «подписанные протоколы» отправил бы человека искать акты,
    // которых нет, — поэтому причина называется своими словами.
    // Имя ограничения приезжает то в message, то в details — смотрим оба.
    if (blocked && /fines_vehicle_id_fkey/i.test(`${error.message} ${error.details ?? ""}`)) {
      return { ok: false, error: "vehicleHasFines" };
    }
    // ДТП (164) держат машину так же: по делу ушёл Unfallbericht страховой,
    // и запись — часть переписки по страховому случаю на десять лет.
    if (blocked && /accidents_vehicle_id_fkey/i.test(`${error.message} ${error.details ?? ""}`)) {
      return { ok: false, error: "vehicleHasAccidents" };
    }
    return { ok: false, error: blocked ? "vehicleHasSignedDocs" : explainDbError(error) };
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
    .select("assigned_employee_id, plate_number")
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
      // Без предложенной замены водитель снимается и с колонки, как и в журнале ниже
      // (H2, 27.09). С заменой имя остаётся «ожидает пересадки» — см. archive-rules.ts.
      ...(keepDriverOnArchive(replacementId as string | null) ? {} : { assigned_employee_id: null }),
    })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);

  if (error) throw new ActionError(explainDbError(error));

  // Машина уже архивирована строкой выше — этот шаг только закрывает открытую
  // историю. Интерактивное действие (не батч): если закрытие не пройдёт
  // (гонка, страж отклонил), followVehicleAssignment бросит ActionError и
  // человек увидит отказ, но архивация машины к этому моменту уже необратима.
  if (vehicle.assigned_employee_id) {
    await followVehicleAssignment(supabase, orgId, vehicleId, { tz: session.organization!.timezone });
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
    // Ошибку проверяем: до миграции 287 у таблицы не было политики вставки, и это
    // уведомление не создавалось НИ РАЗУ — молча. Машина уже выведена, поэтому отказ
    // не роняет действие, но обязан быть виден в журнале.
    const { error: noteError } = await supabase.from("notifications").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      kind: "replacement_suggested",
      // Язык того, кто вывел машину, а не английская строка на всех локалях (L7).
      // Машина — госномером: номер парка людям не показываем (23.10).
      title: `${t(resolveLocale(session.profile?.locale), "replacementSuggested")} · ${vehicle.plate_number}`,
      body: t(resolveLocale(session.profile?.locale), "replacementHint"),
    });
    if (noteError) console.error("[archiveVehicle] replacement notification not saved:", noteError.message);
  }

  await trackAction(session, "archiveVehicle", "ok");
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
  return replacementId as string | null;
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
