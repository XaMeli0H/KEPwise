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
// Журнал audit_log: аннулирование неснимаемо и само хранит кто/когда/почему
// (voided_by/at/void_reason), поэтому провал журнала его не отменяет — как у заправок (151).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { isUuid } from "@/lib/fuel-audit/validate";
import { addDays } from "@/lib/fuel-audit/period";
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
    throw new ActionError("Forbidden");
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
 * забыл»: провал уходит в лог, кнопка «Пересчитать аудит» догонит.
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
  // Решение 31: акт передачи подписан человеком, показание телематики пришло от прибора.
  // Их расхождение чинят новой точкой, а не стиранием доказательства.
  if (before.source === "handover" || before.source === "telematics") {
    return { ok: false, error: "odoNotVoidable" };
  }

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
