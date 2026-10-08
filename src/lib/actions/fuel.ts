// src/lib/actions/fuel.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { trackAction } from "@/lib/activity/track-server";
import { needsOdometerPoint } from "@/lib/fleet/odometer-point";
import { addDays } from "@/lib/fuel-audit/period";
import { halvesBetween, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import {
  firstOfMonth,
  fuelEntryPointTag,
  fuelNumbersProblem,
  isFutureMonth,
  editPointMoment,
  legacyMonthEndMoment,
  monthPointMoment,
} from "@/lib/fuel/month-point";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  if (!canEditModule(session, "fuel")) {
    throw refuseEdit(session);
  }
  return session;
}

/**
 * Пробег из месячной строки — в общий журнал.
 *
 * ПОЧЕМУ. Пробег в этой программе живёт в одном месте: `vehicle_odometer_entries`.
 * Месячный экран, расход, аудит и досье читают журнал, а `fuel_entries.odometer`
 * остаётся числом самой строки. Не записав точку, мы получили бы ровно то, от чего
 * уходили: человек вписал пробег, увидел его в строке — и ни расхода, ни истории.
 * Провал записи гасим в лог: месячная строка уже сохранена, и отменять её из-за
 * производной точки нельзя — пробег допишется обходом одометра.
 *
 * Точка помечена меткой строки (`fuelEntryPointTag`): по ней правка и удаление строки
 * находят свою точку и аннулируют её (ночной аудит 27.09). Возвращает id новой точки.
 */
async function journalMonthlyOdometer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  p: {
    orgId: string; vehicleId: string; entryId: string; odometer: number; periodMonth: string; tz: string; userId: string;
    /** Момент точки при правке строки (`editPointMoment`); не задан — момент нового ввода. */
    recordedAt?: string;
  },
): Promise<string | null> {
  if (!needsOdometerPoint(p.odometer)) return null;
  const { data, error } = await supabase
    .from("vehicle_odometer_entries")
    .insert({
      organization_id: p.orgId,
      vehicle_id: p.vehicleId,
      odometer: Math.round(p.odometer),
      recorded_by: p.userId,
      source: "manual",
      comment: fuelEntryPointTag(p.entryId),
      recorded_at: p.recordedAt ?? monthPointMoment(p.periodMonth, p.tz),
    })
    .select("id");
  if (error || !data?.length) {
    console.error("[fuel] monthly odometer point:", error?.message ?? "refused");
    return null;
  }
  return data[0].id as string;
}

/**
 * Аннулировать точки журнала, которые породила месячная строка, — кроме `keepId`.
 *
 * Своя точка строки — по метке. Точки, записанные до метки (до 27.09), узнаём так же,
 * как их писал старый код: источник `manual`, конец месяца 23:59 и то самое число, что
 * стояло в строке. Чужие показания (обход, телематика, акт) не трогаем: у них нет ни
 * метки, ни этого момента.
 *
 * Провал — в лог, а не отказ: строка уже исправлена, а висящую точку человек увидит и
 * аннулирует сам в «Последних показаниях» на этом же экране.
 */
type EntryPointQuery = {
  orgId: string; vehicleId: string; entryId: string; periodMonth: string; tz: string;
  previousOdometer: number | null;
};

/** Живые точки строки: по метке и точки старого кода (см. `voidEntryPoints`). Меченые — первыми. */
async function readEntryPoints(
  supabase: Awaited<ReturnType<typeof createClient>>,
  p: EntryPointQuery,
): Promise<{ id: string; recorded_at: string; tagged: boolean }[]> {
  const tagged = supabase
    .from("vehicle_odometer_entries")
    .select("id, recorded_at")
    .eq("organization_id", p.orgId)
    .eq("vehicle_id", p.vehicleId)
    .eq("source", "manual")
    .is("voided_at", null)
    .eq("comment", fuelEntryPointTag(p.entryId))
    .limit(50);
  const legacy =
    p.previousOdometer != null && p.previousOdometer > 0
      ? supabase
          .from("vehicle_odometer_entries")
          .select("id, recorded_at")
          .eq("organization_id", p.orgId)
          .eq("vehicle_id", p.vehicleId)
          .eq("source", "manual")
          .is("voided_at", null)
          .eq("comment", "")
          .eq("odometer", Math.round(p.previousOdometer))
          .eq("recorded_at", legacyMonthEndMoment(p.periodMonth, p.tz))
          .limit(50)
      : null;
  const [a, b] = await Promise.all([tagged, legacy]);
  if (a.error) console.error("[fuel] entry points read:", a.error.message);
  if (b?.error) console.error("[fuel] legacy entry points read:", b.error.message);
  const seen = new Set<string>();
  const out: { id: string; recorded_at: string; tagged: boolean }[] = [];
  for (const [rows, isTagged] of [[a.data ?? [], true], [b?.data ?? [], false]] as const) {
    for (const r of rows) {
      const id = r.id as string;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, recorded_at: r.recorded_at as string, tagged: isTagged });
    }
  }
  return out;
}

async function voidEntryPoints(
  supabase: Awaited<ReturnType<typeof createClient>>,
  p: EntryPointQuery & { userId: string; reason: string; keepId?: string | null },
): Promise<void> {
  const ids = (await readEntryPoints(supabase, p)).map((r) => r.id).filter((id) => id !== p.keepId);
  if (!ids.length) return;
  const { data, error } = await supabase
    .from("vehicle_odometer_entries")
    .update({ voided_at: new Date().toISOString(), voided_by: p.userId, void_reason: p.reason })
    .eq("organization_id", p.orgId)
    .in("id", ids)
    .is("voided_at", null)
    .select("id");
  if (error) console.error("[fuel] void entry points:", error.message);
  else if ((data?.length ?? 0) < ids.length) console.error("[fuel] void entry points: refused", ids.length - (data?.length ?? 0));
}

/**
 * Точка месяца сдвинулась — находки аудита (P, N) по соседним половинам посчитаны на
 * старых километрах. «Выстрелил и забыл», как у аннулирования точки.
 */
async function recomputeAround(session: SessionContext, periodMonth: string) {
  const from = firstOfMonth(periodMonth);
  const to = `${periodMonth.slice(0, 7)}-28`;
  await recomputeFindingsQuietly(
    session.organization!.id,
    session.organization!.timezone,
    "fuel: month row",
    { halves: halvesBetween(addDays(from, -16), addDays(to, 20)) },
  );
}

/** Код ошибки записи строки → понятный человеку отказ. Сырой текст — в лог. */
function entryWriteError(error: { code?: string; message: string }): never {
  console.error("[fuel] entry write:", error.message);
  // unique (vehicle_id, period_month): самый частый случай — «дописать литры за
  // сентябрь» второй строкой. Человеку надо сказать, что месяц уже есть и его правят
  // в списке ниже, а не «Нет данных».
  if (error.code === "23505") throw new ActionError("fuelMonthExists");
  if (error.code === "23514") throw new ActionError("invalid_amount");
  if (error.code === "42501") throw new ActionError("Forbidden");
  throw new ActionError("error");
}

export type FuelEntryInput = {
  vehicleId: string;
  periodMonth: string;
  odometer: number;
  liters: number;
  comment?: string;
};

/** Месяц строки: строго «ГГГГ-ММ» и не в будущем (в поясе фирмы). */
function checkPeriod(periodMonth: string, tz: string) {
  if (typeof periodMonth !== "string" || !/^\d{4}-\d{2}(-\d{2})?$/.test(periodMonth)) {
    throw new ActionError("invalid_date");
  }
  // Будущий месяц — всегда опечатка: литров за май 2027 ещё никто не заливал, а точка
  // пробега «на конец мая 2027» перекрыла бы все настоящие показания до неё.
  if (isFutureMonth(periodMonth, todayIn(tz))) throw new ActionError("fuelMonthInFuture");
}

export async function addFuelEntry(input: FuelEntryInput) {
  const session = await requireFuelAccess();
  const tz = session.organization!.timezone;
  checkPeriod(input.periodMonth, tz);
  const problem = fuelNumbersProblem(input.odometer, input.liters);
  if (problem) throw new ActionError(problem);
  const supabase = await createClient();
  await assertOwned(supabase, "vehicles", input.vehicleId, session.organization!.id, "vehicle_not_found");
  const { data, error } = await supabase
    .from("fuel_entries")
    .insert({
      organization_id: session.organization!.id,
      vehicle_id: input.vehicleId,
      period_month: firstOfMonth(input.periodMonth),
      odometer: input.odometer,
      liters: input.liters,
      recorded_by: session.userId,
      comment: input.comment ?? "",
    })
    .select("id")
    .single();
  if (error) entryWriteError(error);
  const pointId = await journalMonthlyOdometer(supabase, {
    orgId: session.organization!.id,
    vehicleId: input.vehicleId,
    entryId: data.id as string,
    odometer: input.odometer,
    periodMonth: input.periodMonth,
    tz,
    userId: session.userId,
  });
  if (pointId) await recomputeAround(session, input.periodMonth);
  await trackAction(session, "addFuelEntry", "ok");
  revalidatePath("/fuel", "layout");
  revalidatePath("/fleet", "layout");
}

export async function updateFuelEntry(input: {
  id: string;
  /** null/undefined — пробег в строке не трогаем (поле правки оставили пустым). */
  odometer?: number | null;
  liters: number;
  comment?: string;
}) {
  const session = await requireFuelAccess();
  const problem = fuelNumbersProblem(input.odometer, input.liters);
  if (problem) throw new ActionError(problem);
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const tz = session.organization!.timezone;
  // Машину и месяц строка знает сама — читаем до правки, чтобы точка журнала легла
  // на нужный месяц, а не на сегодняшний.
  const { data: before, error: readErr } = await supabase
    .from("fuel_entries")
    .select("vehicle_id, period_month, odometer, comment, recorded_at")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readErr) entryWriteError(readErr);
  // Строки нет (удалили в соседней вкладке) — говорим это, а не «сохранено».
  if (!before) throw new ActionError("not_found");
  const nextOdometer = input.odometer == null ? (before.odometer as number) : Math.round(input.odometer);
  const { data: updated, error } = await supabase
    .from("fuel_entries")
    .update({
      odometer: nextOdometer,
      liters: input.liters,
      // Комментарий строки правка не показывает — не стираем его пустой строкой.
      comment: input.comment ?? (before.comment as string) ?? "",
    })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) entryWriteError(error);
  if (!updated?.length) throw new ActionError("Forbidden");

  const previous = before.odometer as number | null;
  // Правка литров или комментария не должна плодить точки с тем же показанием.
  if (previous == null || nextOdometer !== previous) {
    const periodMonth = before.period_month as string;
    // Правка переносит ЧИСЛО, а не время показания (T1, 27.09): новая точка встаёт на
    // момент прежней точки этой строки, а не на «сейчас» — иначе поправка 20.09 к
    // показанию от 10.09 легла бы после обхода 15.09, и журнал показал бы «пробег упал».
    const original = await readEntryPoints(supabase, {
      orgId, vehicleId: before.vehicle_id as string, entryId: input.id, periodMonth, tz,
      previousOdometer: previous,
    });
    const recordedAt = editPointMoment({
      originalPointAt: original[0]?.recorded_at ?? null,
      entryRecordedAt: before.recorded_at as string,
      periodMonth,
      tz,
    });
    // Сначала новая точка, потом аннулирование старой: наоборот, при сбое вставки
    // месяц остался бы вовсе без показания.
    const keepId = await journalMonthlyOdometer(supabase, {
      orgId, vehicleId: before.vehicle_id as string, entryId: input.id,
      odometer: nextOdometer, periodMonth, tz, userId: session.userId, recordedAt,
    });
    await voidEntryPoints(supabase, {
      orgId, vehicleId: before.vehicle_id as string, entryId: input.id, periodMonth, tz,
      userId: session.userId, previousOdometer: previous, keepId,
      reason: t(resolveLocale(session.profile?.locale), "fuelVoidReasonRowEdited"),
    });
    await recomputeAround(session, periodMonth);
  }
  revalidatePath("/fuel", "layout");
  revalidatePath("/fleet", "layout");
  revalidatePath("/inspection", "layout");
}

export async function deleteFuelEntry(id: string) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data, error } = await supabase
    .from("fuel_entries")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id, vehicle_id, period_month, odometer");
  if (error) entryWriteError(error);
  // Ноль строк без ошибки — отказ RLS или строку уже удалили: «удалено» было бы враньём.
  const row = data?.[0];
  if (!row) throw new ActionError("not_found");
  // Точка, которую породила строка, иначе продолжила бы считать километры этого и
  // следующего месяца: «завёл за август вместо сентября, удалил, завёл заново» — и
  // августовская точка с сентябрьским пробегом осталась бы в расходе обоих.
  await voidEntryPoints(supabase, {
    orgId, vehicleId: row.vehicle_id as string, entryId: id, periodMonth: row.period_month as string,
    tz: session.organization!.timezone, userId: session.userId,
    previousOdometer: row.odometer as number | null,
    reason: t(resolveLocale(session.profile?.locale), "fuelVoidReasonRowDeleted"),
  });
  await recomputeAround(session, row.period_month as string);
  await trackAction(session, "deleteFuelEntry", "ok");
  revalidatePath("/fuel", "layout");
  revalidatePath("/fleet", "layout");
  revalidatePath("/inspection", "layout");
}
