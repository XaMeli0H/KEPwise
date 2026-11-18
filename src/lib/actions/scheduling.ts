// src/lib/actions/scheduling.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canEditModule, canWrite, getSessionContext, hasModuleEditRight, hasOrgContext, refuseEdit, SubscriptionReadOnlyError } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { assertOwned } from "./ownership";
import type { LeaveStatus, LeaveType } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { todayIn } from "@/lib/i18n/datetime";
import { parseKmNorm } from "@/lib/tours/norm-input";
import { createLeaveRow } from "@/lib/scheduling/leave-create-server";
import { recomputeKmPlanLater } from "@/lib/fuel-audit/km-plan-trigger-server";

async function requireSchedulingAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "scheduling") ||
    canEditModule(session, "hr");
  if (!canAccess) {
    // Право «изменять» есть, но фирма в режиме «только чтение» (подписка): вкладка,
    // открытая до смены режима, должна услышать настоящую причину, а не «нет прав» —
    // так же, как `requireFuelEdit`.
    const hasRight = hasModuleEditRight(session, "scheduling") || hasModuleEditRight(session, "hr");
    if (hasRight && !canWrite(session)) throw new SubscriptionReadOnlyError();
    throw refuseEdit(session);
  }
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
 * Половины текущего и предыдущего месяца: дальше K не считается (решение 45), и полный проход по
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

/** Номер тура для хранения: без пробелов по краям — « 6402» и «6402» один тур. */
function normalizeTourNumber(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Новый тур в «Операциях → Туры» и из ассистента.
 *
 * Номер уникален в локации (`unique (organization_id, tour_number)`), и до 27.09 повтор
 * падал сырым 23505 через `throw new Error` — в прод-сборке это «Ошибка» без причины
 * (ночной QA, OPS M7). Теперь повтор называется прямо, а номер из архива — с подсказкой
 * вернуть его: второй тур с тем же номером завести нельзя, а вернуть старый можно.
 */
export async function createTour(input: {
  tour_number: string;
  zone?: string | null;
}) {
  const session = await requireSchedulingAccess();
  const tourNumber = normalizeTourNumber(input.tour_number);
  if (!tourNumber) throw new ActionError("errTourNumberEmpty");
  const zone = typeof input.zone === "string" && input.zone.trim() ? input.zone.trim() : null;
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: existing } = await supabase
    .from("tours")
    .select("id, is_active")
    .eq("organization_id", orgId)
    .eq("tour_number", tourNumber)
    .maybeSingle();
  if (existing) {
    throw new ActionError(`${existing.is_active ? "errTourExists" : "errTourInArchive"}:${tourNumber}`);
  }
  const { data, error } = await supabase
    .from("tours")
    .insert({ organization_id: orgId, tour_number: tourNumber, zone })
    .select("id")
    .single();
  // Гонка двух вкладок: номер успели занять между проверкой и вставкой.
  if (error?.code === "23505") throw new ActionError(`errTourExists:${tourNumber}`);
  if (error || !data) throw new ActionError("errTourCreateFailed");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: data.id,
    action: "created",
    payload: { tour_number: tourNumber, zone },
  });
  await recomputeExpectedKm(session, "tour created");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
  revalidatePath("/tourenplanung");
}

/** Индекс тура (колонка zone): почтовые индексы района, свободным текстом. */
const MAX_TOUR_ZONE = 120;

/**
 * Правка тура: номер и индекс (просьба владельца 04.10 — «дозаполнить индекс,
 * поменять»). После импорта туры приходят с номером без индекса, а Auftraggeber иногда
 * перенумеровывает районы. Пустой индекс — стереть его.
 *
 * Номер — та же уникальность, что у создания: занят живым туром — «уже есть»,
 * архивным — «в архиве», вернуть можно его. Ссылки на тур везде по id, кроме
 * старой текстовой копии `vehicles.client_tour_number` (по ней ищет разбор фото
 * жалобы) — её переписываем вместе с номером, иначе фото с новым номером не
 * найдёт машину.
 */
export async function updateTour(input: {
  tour_id: string;
  tour_number: string;
  zone?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireSchedulingAccess();
  } catch (e) {
    return { ok: false, error: e instanceof ActionError ? e.message : "Forbidden" };
  }
  const tourNumber = normalizeTourNumber(input.tour_number);
  if (!tourNumber) return { ok: false, error: "errTourNumberEmpty" };
  const zone = typeof input.zone === "string" && input.zone.trim() ? input.zone.trim().slice(0, MAX_TOUR_ZONE) : null;
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: before } = await supabase
    .from("tours")
    .select("id, tour_number, zone")
    .eq("id", input.tour_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!before) return { ok: false, error: "errRecordGone" };
  const renamed = before.tour_number !== tourNumber;
  if (!renamed && (before.zone ?? null) === zone) return { ok: true };
  if (renamed) {
    const { data: taken } = await supabase
      .from("tours")
      .select("id, is_active")
      .eq("organization_id", orgId)
      .eq("tour_number", tourNumber)
      .neq("id", input.tour_id)
      .maybeSingle();
    if (taken) return { ok: false, error: `${taken.is_active ? "errTourExists" : "errTourInArchive"}:${tourNumber}` };
  }
  const { data: updated, error } = await supabase
    .from("tours")
    .update({ tour_number: tourNumber, zone })
    .eq("id", input.tour_id)
    .eq("organization_id", orgId)
    .select("id");
  // Гонка двух вкладок: номер успели занять между проверкой и записью.
  if (error?.code === "23505") return { ok: false, error: `errTourExists:${tourNumber}` };
  if (error) return { ok: false, error: "errSaveFailed" };
  if (!updated?.length) return { ok: false, error: "errRecordGone" };
  if (renamed) {
    // Служебным ключом и после гарда: UPDATE машин требует права «Автопарк»
    // (116), а у диспетчера туров его может не быть — его сессией копия
    // обновила бы ноль строк без ошибки.
    const { error: vErr } = await createAdminClient()
      .from("vehicles")
      .update({ client_tour_number: tourNumber })
      .eq("organization_id", orgId)
      .eq("tour_id", input.tour_id);
    if (vErr) console.error("[scheduling] updateTour: vehicles copy:", vErr.message);
  }
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: input.tour_id,
    action: "updated",
    payload: { from: { tour_number: before.tour_number, zone: before.zone ?? null }, to: { tour_number: tourNumber, zone } },
  });
  await trackAction(session, "updateTour", "ok");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
  revalidatePath("/tourenplanung");
  revalidatePath("/employees");
  revalidatePath("/fleet");
  return { ok: true };
}

/** Строка таблицы норм: пусто — пропуск, `clear` — снять уже заданную норму. */
export type TourNormRow = { tourId: string; kmNorm?: number | string | null; clear?: boolean };
export type TourNormResult = { ok: boolean; error?: string; saved?: number; skipped?: number };

/** Туров в одной таблице: у фирмы их десятки, тысяча означает подделанную форму. */
const MAX_NORM_ROWS = 1000;
/** Запросов на обновление разом: значения у строк разные, одним UPDATE не выйдет. */
const NORM_PARALLEL = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    const value = parseKmNorm(row.kmNorm);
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

export type FlexNormResult = { ok: boolean; error?: string; saved?: boolean };

/**
 * Норма километров в день для курьеров без тура — одна на локацию (`tour_settings`, 286).
 * План пробега аудита топлива берёт её для дней, когда курьер работал, а тура у него нет.
 *
 * Пусто в поле — «не трогал» (`tourNormNothing`), снятие нормы — отдельный флаг `clear`
 * (как у `saveTourNorms`). Строка пишется ТЕКУЩЕЙ локации из сессии, id с клиента не берём;
 * `updated_by` проставляет триггер. Upsert, который RLS отклонил, возвращает ноль строк без
 * ошибки — поэтому читаем ответ и отвечаем кодом.
 */
export async function saveFlexNorm(input: { kmNorm?: number | string | null; clear?: boolean }): Promise<FlexNormResult> {
  const session = await requireSchedulingAccess();
  const orgId = session.organization!.id;

  let value: number | null;
  if (input?.clear === true) {
    value = null;
  } else {
    const parsed = parseKmNorm(input?.kmNorm);
    if (parsed === "skip") return { ok: false, error: "tourNormNothing" };
    if (parsed === null) return { ok: false, error: "tourNormBad" };
    value = parsed;
  }

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase
    .from("tour_settings")
    .select("flex_km_norm")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) {
    console.error("[scheduling] flex norm read:", readError.message);
    return { ok: false, error: "error" };
  }
  const before = (current as { flex_km_norm: number | null } | null)?.flex_km_norm ?? null;
  // То же значение — успех без записи и без пересчёта находок.
  if (before === value) return { ok: true, saved: false };

  const { data: written, error: writeError } = await supabase
    .from("tour_settings")
    .upsert({ organization_id: orgId, flex_km_norm: value }, { onConflict: "organization_id" })
    .select("organization_id");
  if (writeError) {
    console.error("[scheduling] flex norm write:", writeError.message);
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки — отказ RLS (право отозвали между открытием экрана и сохранением).
  if ((written?.length ?? 0) === 0) return { ok: false, error: "Forbidden" };

  try {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "tour_settings",
      entityId: null,
      action: "flex_norm_saved",
      payload: { from: before, to: value },
    });
  } catch (e) {
    // Норма уже записана — отменять её из-за журнала нельзя: провал уходит в лог сервера.
    console.error("[scheduling] flex norm audit failed (norm kept):", e);
  }
  await trackAction(session, "saveFlexNorm", "ok");
  revalidatePath("/daily/tours");
  // Сначала пересчитываем находки, потом сбрасываем кеш «Топлива» — как в saveTourNorms.
  await recomputeExpectedKm(session, "flex norm");
  revalidatePath("/fuel", "layout");
  return { ok: true, saved: true };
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
  try {
    await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");
  } catch {
    return { ok: false, error: "employee_not_found" };
  }
  const tour = await findOrCreateTour(supabase, orgId, number, input.zone);
  if (!tour) return { ok: false, error: "create_failed" };
  // Номер мог существовать в архиве — возвращаем тур в работу.
  const { data: updated, error } = await supabase
    .from("tours")
    .update({ assigned_employee_id: input.employee_id, is_active: true })
    .eq("id", tour.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return { ok: false, error: "errSaveFailed" };
  if (!updated?.length) return { ok: false, error: "errRecordGone" };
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
  // Кого снимает архив — читаем ДО записи (F-U3, 27.09): журнал должен сказать, с кого
  // сняли тур, иначе «кто вёл тур до архива» после архивации не восстановить.
  const { data: before } = await supabase
    .from("tours")
    .select("assigned_employee_id")
    .eq("id", input.tour_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const removedEmployeeId = input.is_active ? null : ((before?.assigned_employee_id as string | null) ?? null);
  const { data: updated, error } = await supabase
    .from("tours")
    .update({
      is_active: input.is_active,
      // Архивный тур никого не держит — закрепление снимается.
      ...(input.is_active ? {} : { assigned_employee_id: null }),
    })
    .eq("id", input.tour_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return { ok: false, error: "errSaveFailed" };
  // Ноль строк — тур чужой, удалён или политика отказала: «Сохранено» было бы враньём.
  if (!updated?.length) return { ok: false, error: "errRecordGone" };
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "tour",
    entityId: input.tour_id,
    action: input.is_active ? "restored" : "archived",
    payload: removedEmployeeId ? { removed_employee_id: removedEmployeeId } : {},
  });
  // Архив снял закрепление — ещё и обычное «снято» в журнал тура: жалобы определяют
  // водителя по последнему событию assigned/unassigned (258, driver-resolve), событие
  // `archived` они не читают и считали бы снятого водителя всё ещё ведущим тур.
  if (removedEmployeeId) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "tour",
      entityId: input.tour_id,
      action: "unassigned",
      payload: { employee_id: null, removed_employee_id: removedEmployeeId, reason: "archived" },
    });
  }
  // Архив тура снимает закрепление, а значит и ожидание по этой машине; возврат в
  // работу — наоборот. Прошедшие дни архивный тур из ожидания НЕ убирает (решение 51).
  await recomputeExpectedKm(session, input.is_active ? "tour restored" : "tour archived");
  revalidatePath("/scheduling");
  revalidatePath("/daily/tours");
  revalidatePath("/employees");
  return { ok: true };
}

/**
 * FLEX — первым вариантом в выборе тура у сотрудника (решение владельца 04.10):
 * раньше это была галочка в редактировании, а курьера без своего тура ставят
 * там же, где закрепляют туры. FLEX остаётся свойством водителя (`is_flex`) и
 * на доске Tourenplanung уходит вниз списка, как раньше. Свои туры FLEX не
 * снимает — их снимают отдельно.
 *
 * Гард — тот же, что у закрепления тура (scheduling или hr). Пишем служебным
 * ключом: UPDATE сотрудников база даёт только правам «Автопарк»/«Кадры», а
 * блок туров открыт и диспетчеру — его сессией запись дала бы ноль строк.
 */
export async function setEmployeeFlex(input: {
  employee_id: string;
  is_flex: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireSchedulingAccess();
  } catch (e) {
    return { ok: false, error: e instanceof ActionError ? e.message : "Forbidden" };
  }
  const orgId = session.organization!.id;
  const { data: updated, error } = await createAdminClient()
    .from("employees")
    .update({ is_flex: input.is_flex === true })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return { ok: false, error: "errSaveFailed" };
  if (!updated?.length) return { ok: false, error: "errRecordGone" };
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.employee_id,
    action: "updated",
    payload: { is_flex: input.is_flex === true },
  });
  await trackAction(session, "setEmployeeFlex", "ok");
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
  revalidatePath("/tourenplanung");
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
  try {
    // Клиентский id сотрудника: RLS проверяет только организацию тура, не человека.
    await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");
  } catch {
    return { ok: false, error: "employee_not_found" };
  }
  const { data: updated, error } = await supabase
    .from("tours")
    .update({ assigned_employee_id: input.employee_id })
    .eq("id", input.tour_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return { ok: false, error: "errSaveFailed" };
  if (!updated?.length) return { ok: false, error: "errRecordGone" };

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
  if (!input.starts_on || !input.ends_on) throw new ActionError("errFieldMissing");
  if (input.ends_on < input.starts_on) throw new ActionError("invalid_date_range");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");
  // Проверка пересечения, строка и событие журнала — общий хелпер: тем же
  // правилом отпуск ставит форма дня курьера в «Планировке туров».
  await createLeaveRow(supabase, session, {
    employee_id: input.employee_id,
    leave_type: input.leave_type,
    starts_on: input.starts_on,
    ends_on: input.ends_on,
    status: input.status ?? "planned",
    note: input.note ?? "",
  });
  // Отпуск снимает норму км курьера без тура в эти дни (правило K) — пересчёт после ответа.
  const tz = session.organization!.timezone;
  recomputeKmPlanLater(orgId, tz, todayIn(tz), "scheduling: leave", [{ from: input.starts_on, to: input.ends_on }]);
  revalidatePath("/scheduling");
}

export async function setLeaveStatus(input: {
  id: string;
  status: LeaveStatus;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: updated, error } = await supabase
    .from("leaves")
    .update({ status: input.status })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  // Отказ RLS — ноль строк без ошибки; без этой проверки в журнал писалось «одобрено»
  // для отпуска, который не менялся (17.11.2026).
  if (!updated?.length) throw new ActionError("errNoRightsHere");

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
    .select("id, starts_on, ends_on");
  if (error) throw new Error(error.message);
  if (!removed?.length) throw new ActionError("errNoRightsHere");
  const tz = session.organization!.timezone;
  recomputeKmPlanLater(orgId, tz, todayIn(tz), "scheduling: leave", [
    { from: removed[0].starts_on as string, to: removed[0].ends_on as string },
  ]);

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
