// src/lib/actions/fuel-odometer.ts — аннулирование точки одометра (157).
//
// Здесь же раньше жил `saveOdometerRound` — пакетная запись месячного обхода одометра
// для экрана /fuel/odometer. Экрана нет с 21.09 (решение владельца: показание снимают
// на обходе машины, Fahrzeugkontrolle), и пакетной записи не осталось: точку пишет
// `addInspection` через общий вход `insertOdometerPoint` с источником `manual`.
// Аннулирование осталось — это ЕДИНСТВЕННЫЙ способ убрать неверное показание, и без
// него опечатка «999 999 км» навсегда поднимала бы пробег машины.
//
// Гард: право записи в «Топливе» ИЛИ в «Автопарке» (canEditModule — права и биллинг
// вместе). Именно эти два права пускает и update-политика 157: журнал пробега правит
// автопарк, а ради расчёта расхода — топливо. Уже́ний гард на одном «Топливе» означал
// бы, что человек, снявший показание на обходе (право «Автопарк»), не может исправить
// свою же опечатку. Второй слой — RLS 157: update пускает только аннулирование, а
// страж vehicle_odometer_entries_guard_update не даёт тронуть акт передачи и телематику.
// Клиенту уходят только i18n-коды; сырой текст БД — в лог сервера.
//
// Здесь же `correctHandoverOdometer` (221) — исправление пробега акта передачи: верная точка
// + аннулирование ошибочной точки акта. Гард у него уже — только админ фирмы (владелец
// 05.10): карандаш у акта видит только он, обычным сотрудникам действие не нужно.
//
// Журнал audit_log: аннулирование неснимаемо и само хранит кто/когда/почему
// (voided_by/at/void_reason), поэтому провал журнала его не отменяет — как у заправок (151).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, canEditModule, getSessionContext, hasOrgContext, isAdmin, refuseEdit } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { isUuid } from "@/lib/fuel-audit/validate";
import { addDays } from "@/lib/fuel-audit/period";
import { actCorrectionRefusal } from "@/lib/fleet/odometer-rules";
import { todayIn } from "@/lib/i18n/datetime";
import type { SessionContext } from "@/types/database";

const REASON_MAX = 300;
/**
 * Запас в сутки вокруг точки при выборе половин счёта для пересчёта. Половина счёта — не
 * длиннее 16 дней, поэтому ±16 гарантированно захватывает соседние: исчезнувшая точка
 * меняет интервал и ДО себя, и ПОСЛЕ, а находки P и N живут по половинам.
 */
const HALF_MARGIN_DAYS = 16;

type Result = { ok: boolean; error?: string };

async function requireOdometerEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  // Ровно те же два права, что в update-политике 157: гард шире политики означал бы
  // молчаливый ноль строк вместо объяснимого отказа, уже́ — отобранный откат у того,
  // кто показание и снял.
  if (!canEditModule(session, "fuel") && !canEditModule(session, "fleet")) {
    throw refuseEdit(session);
  }
  return session;
}

/**
 * Половины счёта, которых касается отрезок дат вместе с соседями (см. HALF_MARGIN_DAYS).
 * Именно ОТРЕЗОК, а не перечисление дат: половины по краям и внутри не совпадают.
 */
function halvesAround(from: string, to: string): string[] {
  return halvesBetween(addDays(from, -HALF_MARGIN_DAYS), addDays(to, HALF_MARGIN_DAYS));
}

/**
 * Пересчёт находок. Точки одометра — вход расхода (правила P и N), поэтому исчезнувшая
 * точка без пересчёта оставила бы вчерашние находки на новых данных. «Выстрелил и
 * забыл»: провал уходит в лог; догонит следующий проход по тем же половинам (кнопки
 * «Пересчитать аудит» в разделе больше нет).
 */
async function recompute(session: SessionContext, where: string, halves: string[]): Promise<void> {
  await recomputeFindingsQuietly(session.organization!.id, session.organization!.timezone, where, { halves });
}

/**
 * Аннулирование точки одометра: не удаление (журнал append-only, на нём держится расход),
 * а пометка с причиной, кто и когда.
 *
 * Источник проверяем ДО записи, хотя его же стережёт триггер 157: страж кидает
 * `odometer_source_not_voidable` кодом 42501, и человек увидел бы общее «Ошибка» вместо
 * объяснения, почему показание из акта передачи стирать нельзя. Коды стража всё равно
 * разбираются ниже — гонка между чтением и записью возможна.
 */
export async function voidOdometerEntry(id: string, reason: string): Promise<Result> {
  const session = await requireOdometerEdit();
  const orgId = session.organization.id;
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, REASON_MAX) : "";
  // Причина обязательна: аннулированная точка выпадает из расхода, и через месяц никто не
  // вспомнит, была ли это опечатка или спор с водителем.
  if (!cleanReason) return { ok: false, error: "fuelVoidReasonRequired" };

  const supabase = await createClient();
  const { data: before, error: readErr } = await supabase.from("vehicle_odometer_entries")
    .select("id, vehicle_id, odometer, recorded_at, source, voided_at")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-odometer] void read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!before) return { ok: false, error: "notFound" };
  if (before.voided_at) return { ok: false, error: "odoAlreadyVoided" };
  // Телематика — показание прибора (решение 31 в этой части стоит). Точку акта голым
  // аннулированием не снимаем: без верного числа счётчик не опустится, если она была у
  // машины единственной (прогулка 05.10, находка 1), — её исправляют на самом акте.
  if (before.source === "telematics") return { ok: false, error: "odoNotVoidable" };
  if (before.source === "handover") return { ok: false, error: "odoActFixOnAct" };

  const { data, error } = await supabase.from("vehicle_odometer_entries")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: cleanReason })
    .eq("id", id).eq("organization_id", orgId).is("voided_at", null).select("id");
  if (error) {
    console.error("[fuel-odometer] void:", error.message);
    await trackAction(session, "voidOdometerEntry", errorResult(error.code));
    // Коды стража 157 — в объяснения. Сравниваем по тексту: PostgREST доносит `raise
    // exception` в message, а `code` у всех трёх один и тот же — 42501.
    if (error.message.includes("odometer_source_not_voidable")) return { ok: false, error: "odoNotVoidable" };
    if (error.message.includes("odometer_void_cannot_be_undone")) return { ok: false, error: "odoAlreadyVoided" };
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки: точку аннулировали между чтением и записью — или отказ RLS.
  if (!data?.length) return { ok: false, error: "odoAlreadyVoided" };

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "vehicle_odometer_entry", entityId: id, action: "voided",
      payload: {
        reason: cleanReason, source: before.source,
        vehicle_id: before.vehicle_id, odometer: before.odometer, recorded_at: before.recorded_at,
      },
    });
  } catch (e) {
    // Аннулирование уже записано на строке неснимаемо (кто, когда, почему) — не отменяем:
    // снять его не может ни человек, ни этот код (страж 157 запрещает un-void).
    console.error("[fuel-odometer] void audit failed (void kept, recorded on row):", id, e);
  }

  const day = String(before.recorded_at).slice(0, 10);
  await recompute(session, "fuel-odometer: void", halvesAround(day, day));
  await trackAction(session, "voidOdometerEntry", "ok");
  revalidatePath("/fuel", "layout");
  // Показание снимают на обходе — список обходов считает «нет пробега за этот месяц»
  // по живым точкам, и без сброса кеша машина осталась бы «с пробегом».
  revalidatePath("/inspection", "layout");
  // Триггер 157 пересчитал `current_odometer` по живым точкам — он мог УПАСТЬ (в этом и
  // смысл аннулирования опечатки «999 999»), и карточка машины обязана показать новое число.
  revalidatePath("/fleet", "layout");
  return { ok: true };
}

/**
 * Исправление пробега акта передачи (221, владелец 05.10): «в акте 1 111 395, на приборе
 * было 111 395». Акт и его PDF не меняются — подписи стоят под тем числом, которое
 * подписали. Меняется журнал пробега, и в этом порядке:
 *   1. верная точка `manual` тем же моментом, что точка акта, со ссылкой на акт —
 *      расход и «прошлое показание» сразу считаются от верного числа;
 *   2. точка акта аннулируется с причиной — триггер 157 пересчитывает пробег машины по
 *      живым точкам, и верная из шага 1 гарантирует, что живые есть (иначе счётчик не
 *      опустился бы, а обход подсунул бы опечатку «из карточки машины»).
 * Сбой между шагами безопасен: точка акта ещё живая, пробег не изменился, а повтор
 * переиспользует верную точку из шага 1 вместо второй.
 */
export async function correctHandoverOdometer(handoverId: string, correctKm: number, reason: string): Promise<Result> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  // Только админ фирмы (владелец 05.10: «обычным сотрудникам она не нужна»): правка
  // пробега подписанного акта — редкое и ответственное действие. Тот же запрет держит
  // страж БД 221 (`current_user_is_org_admin`), а биллинг — assertCanWrite.
  if (!isAdmin(session)) throw new ActionError("Forbidden");
  assertCanWrite(session);
  const orgId = session.organization.id;
  if (!isUuid(handoverId)) return { ok: false, error: "notFound" };
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, REASON_MAX) : "";
  if (!cleanReason) return { ok: false, error: "fuelVoidReasonRequired" };

  const supabase = await createClient();
  const { data: act, error: actErr } = await supabase.from("vehicle_handovers")
    .select("id, vehicle_id, odometer_km, status")
    .eq("id", handoverId).eq("organization_id", orgId).maybeSingle();
  if (actErr) {
    console.error("[fuel-odometer] act read:", actErr.message);
    return { ok: false, error: "error" };
  }
  if (!act || act.status !== "submitted") return { ok: false, error: "notFound" };
  const km = Number(correctKm);
  const refusal = actCorrectionRefusal(km, act.odometer_km as number);
  if (refusal) return { ok: false, error: refusal };
  const rounded = Math.round(km);

  const { data: points, error: pointsErr } = await supabase.from("vehicle_odometer_entries")
    .select("id, source, odometer, recorded_at, voided_at")
    .eq("organization_id", orgId).eq("handover_id", handoverId)
    .order("recorded_at").order("id")
    .limit(20);
  if (pointsErr) {
    console.error("[fuel-odometer] act points read:", pointsErr.message);
    return { ok: false, error: "error" };
  }
  const actPoint = (points ?? []).find((p) => p.source === "handover");
  // Точки нет — акт старше связи (бэкфилл 221 не нашёл пары). Чинить вслепую, угадывая
  // точку по времени, не берёмся: сказать человеку честнее.
  if (!actPoint) return { ok: false, error: "odoActPointMissing" };
  if (actPoint.voided_at) return { ok: false, error: "odoActAlreadyCorrected" };

  // Повтор после сбоя между шагами: верная точка уже стоит. То же число — берём её;
  // другое (человек передумал) — прежнюю аннулируем, иначе в журнале две «верных».
  const earlier = (points ?? []).find((p) => p.source === "manual" && !p.voided_at);
  if (earlier && earlier.odometer !== rounded) {
    const { data: gone, error: goneErr } = await supabase.from("vehicle_odometer_entries")
      .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: cleanReason })
      .eq("id", earlier.id).eq("organization_id", orgId).is("voided_at", null).select("id");
    if (goneErr || !gone?.length) {
      console.error("[fuel-odometer] act fix: stale correction void:", goneErr?.message ?? "0 rows");
      return { ok: false, error: "error" };
    }
  }
  if (!earlier || earlier.odometer !== rounded) {
    const { data: ins, error: insErr } = await supabase.from("vehicle_odometer_entries")
      .insert({
        organization_id: orgId,
        vehicle_id: act.vehicle_id,
        odometer: rounded,
        recorded_at: actPoint.recorded_at,
        recorded_by: session.userId,
        source: "manual",
        comment: cleanReason,
        handover_id: handoverId,
      })
      .select("id");
    if (insErr || !ins?.length) {
      console.error("[fuel-odometer] act fix insert:", insErr?.message ?? "0 rows");
      await trackAction(session, "correctHandoverOdometer", errorResult(insErr?.code ?? "0rows"));
      return { ok: false, error: "error" };
    }
  }

  const { data: voided, error: voidErr } = await supabase.from("vehicle_odometer_entries")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: cleanReason })
    .eq("id", actPoint.id).eq("organization_id", orgId).is("voided_at", null).select("id");
  if (voidErr || !voided?.length) {
    console.error("[fuel-odometer] act fix void:", voidErr?.message ?? "0 rows");
    await trackAction(session, "correctHandoverOdometer", errorResult(voidErr?.code ?? "0rows"));
    return { ok: false, error: voidErr ? "error" : "odoActAlreadyCorrected" };
  }

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId,
      entityType: "vehicle_handover", entityId: handoverId, action: "odometer_corrected",
      payload: { vehicle_id: act.vehicle_id, from: act.odometer_km, to: rounded, reason: cleanReason },
    });
  } catch (e) {
    // Исправление уже стоит в журнале неснимаемо (кто, когда, почему) — не отменяем.
    console.error("[fuel-odometer] act fix audit failed (fix kept, recorded on rows):", handoverId, e);
  }

  // Пересчёт находок — от прошлой живой точки до следующей (или до сегодня), а не ±16
  // дней от акта: интервал «прошлая → верная → следующая» при обходе раз в месяц длиннее
  // половины счёта, и дальний край остался бы со вчерашними числами (прогулка, находка 5).
  const tz = session.organization.timezone;
  const actDay = String(actPoint.recorded_at).slice(0, 10);
  const [prevRes, nextRes] = await Promise.all([
    supabase.from("vehicle_odometer_entries").select("recorded_at")
      .eq("organization_id", orgId).eq("vehicle_id", act.vehicle_id).is("voided_at", null)
      .lt("recorded_at", actPoint.recorded_at).order("recorded_at", { ascending: false }).limit(1),
    supabase.from("vehicle_odometer_entries").select("recorded_at")
      .eq("organization_id", orgId).eq("vehicle_id", act.vehicle_id).is("voided_at", null)
      .gt("recorded_at", actPoint.recorded_at).order("recorded_at").limit(1),
  ]);
  const from = (prevRes.data?.[0]?.recorded_at as string | undefined)?.slice(0, 10) ?? actDay;
  const to = (nextRes.data?.[0]?.recorded_at as string | undefined)?.slice(0, 10) ?? todayIn(tz);
  await recompute(session, "fuel-odometer: act fix", halvesAround(from < actDay ? from : actDay, to > actDay ? to : actDay));
  await trackAction(session, "correctHandoverOdometer", "ok");
  revalidatePath("/fuel", "layout");
  revalidatePath("/inspection", "layout");
  revalidatePath("/fleet", "layout");
  revalidatePath("/employees", "layout");
  return { ok: true };
}
