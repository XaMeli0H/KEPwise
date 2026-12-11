// src/lib/actions/inspection.ts
"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { explainDbError } from "./explain-error";
import { inspectionDateRefusal } from "@/lib/inspection/date-rules";
import { parseFxDue } from "@/lib/inspection/extinguisher";
import { writeOdometerTrace } from "@/lib/fleet/odometer-trace-server";
import { insertOdometerPoint, needsOdometerPoint, MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { addDays } from "@/lib/fuel-audit/period";
import { todayIn } from "@/lib/i18n/datetime";
import type { InspectionEquipmentKey } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";
import { pushMissingAfterInspection } from "@/lib/inspection/missing-push-server";

/**
 * Запас в сутки вокруг показания при выборе половин счёта для пересчёта находок.
 * Половина счёта — не длиннее 16 дней, поэтому ±16 гарантированно захватывает соседние:
 * новая точка режет интервал расхода и ДО себя, и ПОСЛЕ, а находки P и N живут по
 * половинам. Тот же запас стоял в закрытом обходе одометра.
 */
const HALF_MARGIN_DAYS = 16;

async function requireInspectionAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "inspection") ||
    canEditModule(session, "fleet");
  if (!ok) throw refuseEdit(session);
  return session;
}

export async function addInspection(input: {
  vehicleId: string;
  inspectedOn: string;
  odometer?: number | null;
  condition?: number | null;
  equipment: Partial<Record<InspectionEquipmentKey, boolean>>;
  notes?: string;
  /** «Nächste Prüfung» огнетушителя, «YYYY-MM» (211); пусто — наклейку не переписывали. */
  fireExtinguisherDue?: string | null;
  /** Подпись снимка показания трекера и признак «число взято из него» (спек 2026-10-17). */
  trackerToken?: string;
  trackerFilled?: boolean;
}) {
  const session = await requireInspectionAccess();
  // Потолок показания проверяем ДО записи. С 21.09 пробег снимают здесь, и опечатка
  // «123456789» поднимала бы `current_odometer` навсегда (триггер 157 берёт максимум
  // живых точек) — убрать её можно только аннулированием точки, то есть экраном, который
  // человек ещё не искал. Раньше этот страж стоял в обходе одометра; работа переехала —
  // страж вместе с ней.
  if (typeof input.odometer === "number" && input.odometer > MAX_ODOMETER) {
    throw new ActionError("odoBadReading");
  }
  // Дата обхода — настоящий день и не в будущем (M1, 27.09): опечатка «2062» делала
  // обход «последним» на десятилетия, и машина пропадала из «Нужен обход».
  const dateRefusal = inspectionDateRefusal(input.inspectedOn, todayIn(session.organization!.timezone));
  if (dateRefusal) throw new ActionError(dateRefusal);
  // Срок огнетушителя — только если он отмечен: без огнетушителя в машине срока нет,
  // и напоминания по нему прекращаются (правило в lib/inspection/extinguisher.ts).
  const fx = input.equipment.fire_extinguisher === true ? parseFxDue(input.fireExtinguisherDue, input.inspectedOn) : { due: null };
  if ("refusal" in fx) throw new ActionError(fx.refusal);
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicleId, orgId, "vehicle_not_found");

  const { data: inserted, error } = await supabase.from("vehicle_inspections").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    inspected_on: input.inspectedOn,
    odometer: input.odometer ?? null,
    condition: input.condition ?? null,
    equipment: input.equipment,
    notes: input.notes ?? "",
    inspected_by: session.userId,
    fire_extinguisher_due: fx.due,
  }).select("id").single();
  if (error) {
    console.error("[inspection] insert:", error.message);
    throw new ActionError(explainDbError(error));
  }

  // Пробег из обхода — такая же точка журнала, как внесённая руками: число
  // назвал человек. Своя колонка `vehicle_inspections.odometer` остаётся — это
  // часть самой записи осмотра.
  //
  // Источник `manual`, а не новое значение в констрейнте: с 21.09 обход машины —
  // ЕДИНСТВЕННОЕ место, где человек снимает показание раз в месяц (отдельного «Обхода
  // одометра» больше нет), и число по-прежнему называет человек, а не прибор. Новый
  // источник потребовал бы миграции ради подписи, которая и так верна.
  //
  // `update vehicles.current_odometer` отсюда убран: счётчик считает триггер 157
  // по живым точкам и поднимает его только вверх. Показание, не попавшее в
  // журнал, не видел бы ни расчёт расхода, ни список обходов, и первое же
  // аннулирование точки этой машины стирало его пересчётом.
  let wroteReading = false;
  if (needsOdometerPoint(input.odometer)) {
    const pointError = await insertOdometerPoint(supabase, {
      orgId,
      vehicleId: input.vehicleId,
      odometer: input.odometer,
      recordedBy: session.userId,
      source: "manual",
    });
    if (pointError) {
      console.error("[inspection] odometer point:", pointError);
      throw new ActionError(pointError === "odoBadReading" ? pointError : "errSaveFailed");
    }
    wroteReading = true;
  }

  // След источника привязан к самому осмотру, а не к точке журнала; сбой следа его не ломает.
  if (inserted?.id && typeof input.odometer === "number" && input.odometer > 0) {
    try {
      await writeOdometerTrace({
        orgId,
        vehicleId: input.vehicleId,
        process: "inspection",
        recordId: inserted.id,
        odometer: input.odometer,
        token: input.trackerToken,
        filled: input.trackerFilled,
        recordedBy: session.userId,
      });
    } catch (e) {
      console.error("[inspection] odometer trace:", e);
    }
  }

  // Точка одометра — ВХОД расчёта расхода (правила P и N), и раньше её пересчитывал
  // обход одометра. Экрана нет — пересчёт переехал сюда, иначе аудит показывал бы
  // вчерашние находки на новых километрах и молчал бы об этом. «Выстрелил и забыл»:
  // провал уходит в лог, догонит следующий проход по тем же половинам. Обход БЕЗ показания
  // (человек не вписал пробег) ничего не меняет в расходе — и не платит за пересчёт.
  if (wroteReading) {
    // Половины берём вокруг СЕГОДНЯ, а не вокруг даты обхода: точка журнала помечается
    // моментом записи (`insertOdometerPoint` без `recordedAt`), и обход, внесённый
    // задним числом за прошлый месяц, всё равно режет интервал здесь и сейчас.
    const tz = session.organization!.timezone;
    const day = todayIn(tz);
    await recomputeFindingsQuietly(orgId, tz, "inspection: odometer", {
      halves: halvesBetween(addDays(day, -HALF_MARGIN_DAYS), addDays(day, HALF_MARGIN_DAYS)),
    });
  }

  // Нет огнетушителя, сетки или папки водителя — один push ответственному за парк (10.12).
  // После ответа: человек у машины не ждёт рассылки.
  if (inserted?.id) {
    const inspectionId = inserted.id;
    // Вне запроса (тесты, скрипты) `after` кидает — обход уже записан, и рассылка не
    // должна обрушить сохранение: ошибка уходит в лог.
    try {
      after(() => pushMissingAfterInspection(orgId, input.vehicleId, inspectionId));
    } catch (e) {
      console.error("addInspection: push after() unavailable", e);
    }
  }

  await trackAction(session, "addInspection", "ok");
  // `layout`, а не одна страница: показание видно и в списке обходов («нет пробега за
  // этот месяц»), и в карточке машины — обе должны обновиться.
  revalidatePath("/inspection", "layout");
  revalidatePath(`/fleet/${input.vehicleId}`);
  // Список парка — ради метки огнетушителя и «нет в машине» на строке машины (211, 10.12).
  revalidatePath("/fleet");
  revalidatePath("/reminders");
  // Расход и аудит считаются от этой точки: без сброса кеша «Аналитика» показывала бы
  // пустую группу там, где показание только что появилось.
  if (wroteReading) revalidatePath("/fuel", "layout");
}

/**
 * Обход, внесённый по ошибке (не та машина, опечатка в дате), — аннулируется с
 * причиной, а не удаляется (M1, 27.09; миграция 191). Строка остаётся в истории
 * обходов с пометкой «аннулирован: причина», но выпадает из сроков, ленты машины
 * и досье. Снять аннулирование нельзя — страж 191.
 *
 * Точку одометра, записанную тем же обходом, это НЕ трогает: у неё свой путь
 * аннулирования в журнале пробега на той же карточке (решение 157: пробег чинят
 * там, где он виден вместе с источником).
 */
export async function voidInspection(
  id: string,
  vehicleId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  let session;
  try {
    session = await requireInspectionAccess();
  } catch (e) {
    return { ok: false, error: e instanceof ActionError ? e.digest : "Forbidden" };
  }
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
  if (!cleanReason) return { ok: false, error: "fuelVoidReasonRequired" };
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data, error } = await supabase
    .from("vehicle_inspections")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: cleanReason })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .is("voided_at", null)
    .select("id");
  if (error) {
    console.error("[inspection] void:", error.message);
    if (error.message.includes("inspection_void_cannot_be_undone")) return { ok: false, error: "inspAlreadyVoided" };
    return { ok: false, error: explainDbError(error) };
  }
  // Ноль строк без ошибки: уже аннулирован соседней вкладкой — или отказ политики.
  if (!data?.length) return { ok: false, error: "inspAlreadyVoided" };
  revalidatePath("/inspection", "layout");
  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath("/fleet");
  revalidatePath("/reminders");
  return { ok: true };
}
