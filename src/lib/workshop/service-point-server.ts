// Серверная (I/O), но НЕ "use server": вызывается изнутри уже проверенных
// экшенов ремонта. Экспорт из файла "use server" становится публичным action-id
// без гарда — тот же довод, что в `fleet/assignment-server.ts`.
//
// Решения («что вернуть», «какой снимок записать») — в чистых функциях
// `service-plan.ts` с тестами; здесь только чтение и запись. Каждая запись
// проверяется `.select()`: отказ RLS — это ноль строк без ошибки, и «точка
// откатилась» без проверки было бы неправдой.
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import type { createClient } from "@/lib/supabase/server";
import {
  repairPointTransition,
  restoreAction,
  snapshotForApply,
  type RepairPointState,
} from "@/lib/workshop/service-plan";
import type { ServicePointSnapshot, VehicleServicePoint } from "@/types/database";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Колонки ремонта, которые нужны точке отсчёта. `is_service` сама точка не
 * использует, но её читают из этой же строки: снятая галочка «плановое ТО» меняет
 * счётчик «До ТО» у машины, и второй запрос за тем же ремонтом был бы лишним.
 */
export const REPAIR_POINT_COLUMNS =
  "id, vehicle_id, status, service_item_id, odometer, occurred_on, service_point_before, is_service";

export interface RepairPointRow extends RepairPointState {
  id: string;
  vehicle_id: string;
  service_point_before: ServicePointSnapshot | null;
  /** Необязательное: объекты `after` в экшенах собираются без него. */
  is_service?: boolean;
}

async function readPoint(
  supabase: Supabase,
  companyId: string,
  vehicleId: string,
  itemId: string,
): Promise<VehicleServicePoint | null> {
  const { data, error } = await supabase
    .from("vehicle_service_points")
    .select("*")
    .eq("company_id", companyId)
    .eq("vehicle_id", vehicleId)
    .eq("item_id", itemId)
    .maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  return (data as VehicleServicePoint | null) ?? null;
}

async function writeSnapshot(
  supabase: Supabase,
  orgId: string,
  repairId: string,
  snapshot: ServicePointSnapshot | null,
): Promise<void> {
  const { data, error } = await supabase
    .from("repairs")
    .update({ service_point_before: snapshot })
    .eq("id", repairId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
}

/** Вернуть точку пункта к снимку ремонта (если она всё ещё от этого ремонта). */
async function restorePoint(
  supabase: Supabase,
  orgId: string,
  companyId: string,
  repair: RepairPointRow,
  itemId: string,
): Promise<void> {
  const snapshot = repair.service_point_before;
  // Снимка нет — ремонт закрыт до 149 или точку не двигал: возвращать не к чему.
  if (!snapshot) return;
  const current = await readPoint(supabase, companyId, repair.vehicle_id, itemId);

  let previousExists = false;
  if (snapshot.set_by_repair_id && snapshot.set_by_repair_id !== repair.id) {
    // Без фильтра по локации намеренно: прежний ремонт мог быть заведён в другой
    // локации той же компании до переезда машины (132). RLS отвечает за границу.
    const { data } = await supabase
      .from("repairs")
      .select("id")
      .eq("id", snapshot.set_by_repair_id)
      .maybeSingle();
    previousExists = Boolean(data);
  }

  const action = restoreAction(current, snapshot, repair.id, previousExists);
  if (action.kind === "delete") {
    const { data, error } = await supabase
      .from("vehicle_service_points")
      .delete()
      .eq("company_id", companyId)
      .eq("vehicle_id", repair.vehicle_id)
      .eq("item_id", itemId)
      .select("vehicle_id");
    if (error) throw new ActionError(explainDbError(error));
    if (!data?.length) throw new ActionError("errNoRightsHere");
  } else if (action.kind === "update") {
    const { data, error } = await supabase
      .from("vehicle_service_points")
      .update(action.values)
      .eq("company_id", companyId)
      .eq("vehicle_id", repair.vehicle_id)
      .eq("item_id", itemId)
      .select("vehicle_id");
    if (error) throw new ActionError(explainDbError(error));
    if (!data?.length) throw new ActionError("errNoRightsHere");
  }
  // Снимок израсходован: либо вернули, либо точку с тех пор правили — тогда
  // её данные новее снимка, и хранить его дальше значит однажды откатить чужое.
  await writeSnapshot(supabase, orgId, repair.id, null);
}

/**
 * Поставить точку по данным САМОГО РЕМОНТА: ремень поменяли 12.08 на 240 000,
 * ремонт закрыли 05.09 на 252 000 — иначе следующая замена опоздает на 12 000 км.
 * Пробег ремонта пуст — берём текущий пробег машины.
 */
async function applyPoint(
  supabase: Supabase,
  orgId: string,
  companyId: string,
  repair: RepairPointRow,
  itemId: string,
  mode: "fresh" | "refresh",
  existingSnapshot: ServicePointSnapshot | null,
): Promise<void> {
  const current = await readPoint(supabase, companyId, repair.vehicle_id, itemId);
  // Правка пробега или даты закрытого ремонта: точку с тех пор мог поправить
  // человек или другой ремонт — тогда их данные новее, не перетираем.
  if (mode === "refresh" && current?.set_by_repair_id !== repair.id) return;

  let odometer = repair.odometer;
  if (odometer == null) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("current_odometer")
      .eq("id", repair.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    odometer = (v?.current_odometer as number | undefined) ?? 0;
  }

  if (mode === "fresh") {
    await writeSnapshot(supabase, orgId, repair.id, snapshotForApply(current, repair.id, existingSnapshot));
  }

  const { data, error } = await supabase
    .from("vehicle_service_points")
    .upsert(
      {
        company_id: companyId,
        vehicle_id: repair.vehicle_id,
        item_id: itemId,
        last_done_odometer: odometer,
        last_done_on: repair.occurred_on,
        set_by_repair_id: repair.id,
        skipped_at: null,
        skip_reason: "",
      },
      { onConflict: "vehicle_id,item_id" },
    )
    .select("vehicle_id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
}

/**
 * Согласовать точки отсчёта со сменой ремонта `before` → `after`.
 * `before = null` — ремонт только что создан; `after = null` — его удаляют
 * (звать ДО удаления: снимок лежит в строке ремонта).
 *
 * Порядок: сначала вернуть старый пункт, потом применить новый — при смене пункта
 * у закрытого ремонта обе операции идут по одной и той же строке снимка.
 */
export async function syncRepairServicePoint(
  supabase: Supabase,
  orgId: string,
  companyId: string,
  before: RepairPointRow | null,
  after: RepairPointRow | null,
): Promise<void> {
  const tr = repairPointTransition(before, after);
  let snapshot = before?.service_point_before ?? after?.service_point_before ?? null;
  if (tr.restoreItemId && before) {
    await restorePoint(supabase, orgId, companyId, before, tr.restoreItemId);
    snapshot = null;
  }
  if (tr.applyItemId && tr.mode && after) {
    await applyPoint(supabase, orgId, companyId, after, tr.applyItemId, tr.mode, snapshot);
  }
}
