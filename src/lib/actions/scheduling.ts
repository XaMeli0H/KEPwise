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
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { todayIn } from "@/lib/i18n/datetime";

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

/**
 * Ожидаемый пробег аудита топлива считается от нормы тура и от того, кто этот тур вёл
 * (§ 5.7, решение 44), поэтому правка туров обязана догнать находки.
 *
 * СЛУЖЕБНЫМ КЛЮЧОМ И ПОСЛЕ ГАРДА. Этот файл открыт правам `scheduling` и `hr`, а права
 * `fuel` у диспетчера может не быть вовсе: его сессией пересчёт обновил бы ноль строк без
 * единой ошибки (прецедент — `release-server`). «Выстрелил и забыл»: находки производные,
 * их отставание не повод отменять уже сохранённый тур.
 *
 * Половины — текущая и предыдущая: дальше K не считается (решение 45), и полный проход по
 * всей истории организации здесь был бы чтением всей выписки ради одной нормы.
 */
async function recomputeExpectedKm(
  session: Awaited<ReturnType<typeof requireSchedulingAccess>>,
  why: string,
): Promise<void> {
  const tz = session.organization!.timezone;
  await recomputeFindingsQuietly(session.organization!.id, tz, `scheduling: ${why}`, {
    halves: currentAndPreviousHalves(todayIn(tz)),
  });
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
  await recomputeExpectedKm(session, "tour created");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
}

/** Строка таблицы норм: пусто — пропуск, `clear` — снять уже заданную норму. */
export type TourNormRow = { tourId: string; kmNorm?: number | string | null; clear?: boolean };
export type TourNormResult = { ok: boolean; error?: string; saved?: number; skipped?: number };

/** Туров в одной таблице: у фирмы их десятки, тысяча означает подделанную форму. */
const MAX_NORM_ROWS = 1000;
/** Потолок нормы — тот же, что в CHECK миграции 159: круг развозного дня. */
const MAX_KM_NORM = 2000;
/** Запросов на обновление разом: значения у строк разные, одним UPDATE не выйдет. */
const NORM_PARALLEL = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Норма из таблицы. Пусто (null, пустая строка, одни пробелы) — пропуск, а не
 * ноль: ноль километров у живого тура невозможен, и схема его не принимает.
 * Пробелы и точки разрядов («1 240», «1.240») убираем — так число вводят.
 */
function parseNorm(value: unknown): number | null | "skip" {
  if (value === null || value === undefined) return "skip";
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 && value <= MAX_KM_NORM ? value : null;
  }
  if (typeof value !== "string") return null;
  const s = value.replace(/[\s.  ']/g, "");
  if (s === "") return "skip";
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= MAX_KM_NORM ? n : null;
}

/**
 * Массовый ввод норм километров: вся таблица «тур — норма» уходит одним
 * действием (решение 48). После импорта сотрудников туров бывает несколько
 * десятков, и по одной форме на тур их никто не заполнит.
 *
 * Пустая строка пропускается молча — «до этого тура ещё не дошли» не ошибка.
 * Снятие нормы приходит отдельным флагом `clear`, а не пустым полем: иначе
 * «не трогал» и «убери» были бы неразличимы, и один неаккуратный проход по
 * таблице стёр бы нормы всей фирме.
 */
export async function saveTourNorms(rows: TourNormRow[]): Promise<TourNormResult> {
  const session = await requireSchedulingAccess();
  const orgId = session.organization!.id;

  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, error: "tourNormNothing" };
  if (rows.length > MAX_NORM_ROWS) return { ok: false, error: "error" };

  // Один тур — одно значение: повтор в пачке значит подделанную форму, и
  // побеждало бы последнее вписанное молча.
  const wanted = new Map<string, number | null>();
  let skipped = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object" || typeof row.tourId !== "string" || !UUID_RE.test(row.tourId)) {
      return { ok: false, error: "notFound" };
    }
    if (row.clear === true) {
      wanted.set(row.tourId, null);
      continue;
    }
    const value = parseNorm(row.kmNorm);
    if (value === "skip") {
      skipped++;
      continue;
    }
    if (value === null) return { ok: false, error: "tourNormBad" };
    wanted.set(row.tourId, value);
  }
  if (wanted.size === 0) return { ok: false, error: "tourNormNothing" };

  const supabase = await createClient();
  const ids = [...wanted.keys()];
  const { data: known, error: readError } = await supabase
    .from("tours")
    .select("id, tour_number, km_norm")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (readError) {
    console.error("[scheduling] tour norms read:", readError.message);
    return { ok: false, error: "error" };
  }
  // Чужой или исчезнувший тур — отказ всей таблице: список туров экран взял из
  // этой же организации, и расхождение значит устаревшую форму.
  if ((known?.length ?? 0) !== ids.length) return { ok: false, error: "notFound" };

  type KnownTour = { id: string; tour_number: string; km_norm: number | null };
  const changed = ((known as KnownTour[] | null) ?? []).filter(
    (tr) => (tr.km_norm ?? null) !== wanted.get(tr.id),
  );
  // Ничего не изменилось — это успех, а не ошибка: человек нажал «Сохранить»
  // после того, как вернул прежние числа.
  if (changed.length === 0) return { ok: true, saved: 0, skipped };

  let saved = 0;
  let refused = false;
  for (let i = 0; i < changed.length; i += NORM_PARALLEL) {
    const part = changed.slice(i, i + NORM_PARALLEL);
    const results = await Promise.all(
      part.map((tr) =>
        supabase
          .from("tours")
          .update({ km_norm: wanted.get(tr.id) ?? null })
          .eq("id", tr.id)
          .eq("organization_id", orgId)
          .select("id"),
      ),
    );
    for (const res of results) {
      if (res.error) {
        console.error("[scheduling] tour norm update:", res.error.message);
        // Часть таблицы уже записана — общий отказ заставил бы человека вбить
        // те же числа второй раз, не зная, что половина сохранена.
        return { ok: false, error: saved > 0 ? "tourNormPartial" : "error", saved, skipped };
      }
      // Ноль строк без ошибки на update — отказ RLS: право отозвали между
      // открытием экрана и сохранением.
      if ((res.data?.length ?? 0) === 0) refused = true;
      else saved += 1;
    }
  }

  if (saved > 0) {
    try {
      // Одно событие на всю таблицу, а не по строке на тур: правка норм — один
      // проход человека, и журнал должен читаться так же.
      await recordAuditEvent({
        organizationId: orgId,
        actorId: session.userId,
        entityType: "tour",
        entityId: null,
        action: "norms_saved",
        payload: {
          tours: changed.slice(0, 200).map((tr) => ({
            id: tr.id,
            tour_number: tr.tour_number,
            from: tr.km_norm,
            to: wanted.get(tr.id) ?? null,
          })),
        },
      });
    } catch (e) {
      // Нормы уже записаны — отменять их из-за журнала нельзя (как у
      // аннулирования заправки): провал уходит в лог сервера.
      console.error("[scheduling] tour norms audit failed (norms kept):", e);
    }
    revalidatePath("/daily/tours");
    // Ожидаемый пробег аудита топлива считается от нормы: сначала пересчитываем
    // находки, потом сбрасываем кеш — иначе экраны «Топлива» показывали бы
    // вчерашние числа как сегодняшние.
    await recomputeExpectedKm(session, "tour norms");
    revalidatePath("/fuel", "layout");
  }

  if (refused) return { ok: false, error: saved > 0 ? "tourNormPartial" : "Forbidden", saved, skipped };
  return { ok: true, saved, skipped };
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
  await recomputeExpectedKm(session, "tour assigned");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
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
  // Архив тура снимает закрепление, а значит и ожидание по этой машине; возврат в
  // работу — наоборот. Прошедшие дни архивный тур из ожидания НЕ убирает (решение 51).
  await recomputeExpectedKm(session, input.is_active ? "tour restored" : "tour archived");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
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
  await recomputeExpectedKm(session, input.employee_id ? "tour assigned" : "tour unassigned");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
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
