// src/lib/actions/fuel-odometer.ts — месячный обход одометра и аннулирование точки (157).
// Гард: модуль 'fuel', запись (canEditModule — права и биллинг вместе). Второй слой — RLS 157:
// insert показаний открыт edit_org_ids('fuel'), update пускает только аннулирование, а страж
// vehicle_odometer_entries_guard_update не даёт тронуть акт передачи и телематику.
// Клиенту уходят только i18n-коды; сырой текст БД — в лог сервера.
//
// ПОЧЕМУ ЗДЕСЬ НЕТ `update vehicles.current_odometer`. Его ставит after-триггер
// vehicle_odometer_sync_current (157) по ЖИВЫМ точкам: у человека с одним правом `fuel: edit`
// правка `vehicles` вернула бы ноль строк без ошибки (её правит автопарк), экран сказал бы
// «сохранено», а пробег остался бы прошлогодним — и напоминание о ТО не пришло бы. Считать
// счётчик из этого действия значит спорить с триггером и писать то вверх, то вниз.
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
import { addDays, daysInMonth } from "@/lib/fuel-audit/period";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { chunk } from "@/lib/fuel-audit/recompute-diff";
import { todayIn } from "@/lib/i18n/datetime";
import type { SessionContext } from "@/types/database";

const REASON_MAX = 300;
/** Машин в одном обходе: парк пилота — десятки, тысяча строк означает подделанную форму. */
const MAX_ROWS = 1000;
/** Строк в одной вставке — как в пакетной вставке выписки. */
const WRITE_CHUNK = 200;
/** Значений в одном `in(...)`: длинный список uuid не влезает в адрес запроса. */
const IDS_PER_QUERY = 200;
/**
 * Потолок показания. В схеме стоит только `odometer >= 0`, и опечатка «123456789» прошла бы:
 * она навсегда поднимет `current_odometer` (триггер берёт максимум живых точек), а починить
 * это можно лишь аннулированием — то есть экраном, который человек ещё не нашёл. Два
 * миллиона километров развозной фургон не проезжает.
 */
const MAX_ODOMETER = 2_000_000;
/**
 * Запас в сутки вокруг обхода при выборе половин счёта для пересчёта. Половина счёта — не
 * длиннее 16 дней, поэтому ±16 гарантированно захватывает соседние: новая точка меняет
 * интервал и ДО себя, и ПОСЛЕ, а находки P и N живут по половинам.
 */
const HALF_MARGIN_DAYS = 16;

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

type Result = { ok: boolean; error?: string };

/** Одна строка обхода: пусто — «не записали», и это не ноль километров. */
export type OdometerRoundRow = { vehicleId: string; odometer: number | string | null };
export type OdometerRoundResult = Result & { saved?: number; skipped?: number };

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Показание из формы. Пусто (null, пустая строка, одни пробелы) — пропуск, а не ноль:
 * ноль километров у живой машины — это находка «показание не растёт» на пустом месте.
 * Пробелы и точки разрядов («123 456», «123.456») убираем: так число выглядит в форме.
 */
function parseReading(value: unknown): number | null | "skip" {
  if (value === null || value === undefined) return "skip";
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > MAX_ODOMETER) return null;
    return value;
  }
  if (typeof value !== "string") return null;
  const s = value.replace(/[\s.  ']/g, "");
  if (s === "") return "skip";
  if (!/^\d{1,8}$/.test(s)) return null;
  const n = Number(s);
  return n > MAX_ODOMETER ? null : n;
}

/**
 * Половины счёта, которых касается отрезок дат вместе с соседями (см. HALF_MARGIN_DAYS).
 * Именно ОТРЕЗОК, а не перечисление четырёх дат: половины по краям и внутри не совпадают.
 * Обход за сентябрь с запасом даёт 16.08–15.10, и перечисление концов пропускало ровно
 * первую половину октября — находки «перерасход» и «показание не растёт» за 1–15 октября
 * оставались вчерашними, потому что новая точка 30.09 режет интервал, который раньше
 * тянулся через неё. Молча: экран показывал бы старые числа как актуальные.
 */
function halvesAround(from: string, to: string): string[] {
  return halvesBetween(addDays(from, -HALF_MARGIN_DAYS), addDays(to, HALF_MARGIN_DAYS));
}

/**
 * Пересчёт находок после обхода. Точки одометра — вход расхода (правила P и N), поэтому
 * обход без пересчёта оставил бы вчерашние находки на новых данных. «Выстрелил и забыл»:
 * провал уходит в лог, кнопка «Пересчитать аудит» догонит.
 */
async function recompute(session: SessionContext, where: string, halves: string[]): Promise<void> {
  await recomputeFindingsQuietly(session.organization!.id, session.organization!.timezone, where, { halves });
}

/**
 * Обход одометра за месяц: пишет точки `monthly_round` всем заполненным строкам разом.
 *
 * Момент точки — более ранний из «23:59 последнего дня месяца» и «сейчас» (решение 30):
 * обход за ТЕКУЩИЙ месяц иначе записал бы показание в будущее, и интервал расхода до него
 * получил бы километры, которых машина ещё не проехала. Пояс — организации: 23:59 по
 * Берлину это 21:59 UTC, и на сервере в облаке «полночь» без пояса уехала бы на сутки.
 */
export async function saveOdometerRound(month: string, rows: OdometerRoundRow[]): Promise<OdometerRoundResult> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  const tz = session.organization.timezone;

  const m = typeof month === "string" ? MONTH_RE.exec(month.trim()) : null;
  if (!m) return { ok: false, error: "odoMonthInvalid" };
  // Месяц вперёд не пишем даже «на 23:59 последнего дня»: точка всё равно оказалась бы в
  // будущем, а не обрезалась «сейчас». Границу берём в поясе организации (todayIn).
  if (month.trim() > todayIn(tz).slice(0, 7)) return { ok: false, error: "odoMonthInvalid" };
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, error: "odoNothingToSave" };
  if (rows.length > MAX_ROWS) return { ok: false, error: "error" };

  // Одна машина — одна точка за обход: повтор в пачке дал бы два показания на одну минуту,
  // и интервал между ними — ноль километров за ноль суток. Побеждает последнее введённое.
  const readings = new Map<string, number>();
  let skipped = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object" || !isUuid(row.vehicleId)) return { ok: false, error: "notFound" };
    const value = parseReading(row.odometer);
    if (value === "skip") {
      skipped++;
      continue;
    }
    if (value === null) return { ok: false, error: "odoBadReading" };
    // Ноль — пустое поле, а не показание: точка «0 км» становится показанием месяца, и
    // расход за этот месяц уже не посчитать (прод, 21.09). С 169 его не примет и сама
    // таблица (`check (odometer > 0)`), а отказ базы посреди пачки — это половина
    // сохранённого обхода вместо понятного «проверь эту строку».
    if (value === 0) return { ok: false, error: "odoZeroReading" };
    readings.set(row.vehicleId, value);
  }
  if (readings.size === 0) return { ok: false, error: "odoNothingToSave" };

  const supabase = await createClient();
  // Машины — своей организации. Архивные принимаются намеренно (решение 39): обход месяца,
  // в котором машина ещё работала, заводят и после её вывода из парка, иначе расход за тот
  // месяц не посчитается никогда.
  const ids = [...readings.keys()];
  const known = new Set<string>();
  for (const part of chunk(ids, IDS_PER_QUERY)) {
    const { data, error } = await supabase.from("vehicles").select("id")
      .eq("organization_id", orgId).in("id", part);
    if (error) {
      console.error("[fuel-odometer] vehicles read:", error.message);
      return { ok: false, error: "error" };
    }
    for (const v of data ?? []) known.add(v.id as string);
  }
  // Чужая или исчезнувшая машина — отказ всему обходу, а не тихий пропуск: список машин
  // экран взял из этой же организации, и расхождение значит устаревшую форму.
  if (known.size !== ids.length) return { ok: false, error: "notFound" };

  const [, year, mm] = m;
  const lastDay = `${year}-${mm}-${String(daysInMonth(Number(year), Number(mm))).padStart(2, "0")}`;
  const endOfMonth = localToUtcIso(`${lastDay}T23:59`, tz);
  const now = new Date().toISOString();
  const recordedAt = Date.parse(endOfMonth) < Date.parse(now) ? endOfMonth : now;

  // Все строки пачки одного состава — иначе PostgREST подставил бы NULL там, где ключа в
  // строке нет (он строит один INSERT по объединению ключей).
  const insertRows = ids.map((vehicleId) => ({
    organization_id: orgId,
    vehicle_id: vehicleId,
    odometer: readings.get(vehicleId)!,
    recorded_at: recordedAt,
    recorded_by: session.userId,
    comment: "",
    source: "monthly_round" as const,
  }));

  let saved = 0;
  let partial = false;
  for (const part of chunk(insertRows, WRITE_CHUNK)) {
    const { data, error } = await supabase.from("vehicle_odometer_entries").insert(part).select("id");
    if (error) {
      console.error("[fuel-odometer] round insert:", error.message);
      await trackAction(session, "saveOdometerRound", errorResult(error.code));
      // Часть пачек уже записана — сказать «ничего не вышло» значит соврать: человек
      // переоткроет месяц и увидит половину обхода. Отдельный код именно про это.
      return { ok: false, error: saved > 0 ? "odoRoundPartial" : "error", saved, skipped };
    }
    // Ноль строк без ошибки на insert — отказ RLS (право fuel: edit отозвали между
    // открытием экрана и сохранением).
    if ((data?.length ?? 0) < part.length) partial = true;
    saved += data?.length ?? 0;
  }

  if (saved > 0) {
    await recompute(session, "fuel-odometer: round", halvesAround(`${year}-${mm}-01`, lastDay));
    await trackAction(session, "saveOdometerRound", partial ? errorResult("partial") : "ok");
    revalidatePath("/fuel", "layout");
    // Пробег машины поднял триггер 157 — карточки автопарка и напоминания о ТО считаются
    // от него, и без сброса кеша экран показывал бы прошлый месяц.
    revalidatePath("/fleet", "layout");
  }
  if (partial) return { ok: false, error: saved > 0 ? "odoRoundPartial" : "Forbidden", saved, skipped };
  return { ok: true, saved, skipped };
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
  const session = await requireFuelEdit();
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
  // Триггер 157 пересчитал `current_odometer` по живым точкам — он мог УПАСТЬ (в этом и
  // смысл аннулирования опечатки «999 999»), и карточка машины обязана показать новое число.
  revalidatePath("/fleet", "layout");
  return { ok: true };
}
