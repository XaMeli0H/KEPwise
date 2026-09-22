// src/lib/actions/inspection.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { insertOdometerPoint, needsOdometerPoint, MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { addDays } from "@/lib/fuel-audit/period";
import { todayIn } from "@/lib/i18n/datetime";
import type { InspectionEquipmentKey } from "@/types/database";
import { trackAction } from "@/lib/activity/track-server";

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
  if (!ok) throw new ActionError("Forbidden");
  return session;
}

export async function addInspection(input: {
  vehicleId: string;
  inspectedOn: string;
  odometer?: number | null;
  condition?: number | null;
  equipment: Partial<Record<InspectionEquipmentKey, boolean>>;
  notes?: string;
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
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", input.vehicleId, orgId, "vehicle_not_found");

  const { error } = await supabase.from("vehicle_inspections").insert({
    organization_id: orgId,
    vehicle_id: input.vehicleId,
    inspected_on: input.inspectedOn,
    odometer: input.odometer ?? null,
    condition: input.condition ?? null,
    equipment: input.equipment,
    notes: input.notes ?? "",
    inspected_by: session.userId,
  });
  if (error) throw new Error(error.message);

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
    if (pointError) throw new Error(pointError);
    wroteReading = true;
  }

  // Точка одометра — ВХОД расчёта расхода (правила P и N), и раньше её пересчитывал
  // обход одометра. Экрана нет — пересчёт переехал сюда, иначе аудит показывал бы
  // вчерашние находки на новых километрах и молчал бы об этом. «Выстрелил и забыл»:
  // провал уходит в лог, кнопка «Пересчитать аудит» догонит. Обход БЕЗ показания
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

  await trackAction(session, "addInspection", "ok");
  // `layout`, а не одна страница: показание видно и в списке обходов («нет пробега за
  // этот месяц»), и в карточке машины — обе должны обновиться.
  revalidatePath("/inspection", "layout");
  revalidatePath(`/fleet/${input.vehicleId}`);
  revalidatePath("/reminders");
  // Расход и аудит считаются от этой точки: без сброса кеша «Аналитика» показывала бы
  // пустую группу там, где показание только что появилось.
  if (wroteReading) revalidatePath("/fuel", "layout");
}

export async function deleteInspection(id: string, vehicleId: string) {
  const session = await requireInspectionAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicle_inspections")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/inspection");
  revalidatePath(`/fleet/${vehicleId}`);
}
