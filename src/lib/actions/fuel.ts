// src/lib/actions/fuel.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { trackAction } from "@/lib/activity/track-server";
import { insertOdometerPoint, needsOdometerPoint } from "@/lib/fleet/odometer-point";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { daysInMonth } from "@/lib/fuel-audit/period";

async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  if (!canEditModule(session, "fuel")) {
    throw new ActionError("Forbidden");
  }
  return session;
}

// Accepts "YYYY-MM" or any ISO date; normalizes to the first of that month.
function firstOfMonth(period: string): string {
  return `${period.slice(0, 7)}-01`;
}

/**
 * Момент, к которому относится показание месячной строки: конец её месяца в поясе
 * фирмы. Не «сейчас»: строку за август заводят в сентябре, и точка с текущим
 * моментом приписала бы августовские километры сентябрю — съехали бы интервалы
 * расхода у обоих месяцев сразу.
 */
function monthEndMoment(periodMonth: string, tz: string): string {
  const [y, m] = firstOfMonth(periodMonth).split("-").map(Number);
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  // Полночь СЛЕДУЮЩИХ суток минус ничего не берём: 23:59 достаточно и остаётся
  // внутри месяца, как и у месячного обхода одометра.
  return localToUtcIso(`${last}T23:59`, tz);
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
 */
async function journalMonthlyOdometer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  p: { orgId: string; vehicleId: string; odometer: number; periodMonth: string; tz: string; userId: string; previous?: number | null },
): Promise<void> {
  if (!needsOdometerPoint(p.odometer, p.previous)) return;
  const failed = await insertOdometerPoint(supabase, {
    orgId: p.orgId,
    vehicleId: p.vehicleId,
    odometer: p.odometer,
    recordedBy: p.userId,
    source: "manual",
    recordedAt: monthEndMoment(p.periodMonth, p.tz),
  });
  if (failed) console.error("[fuel] monthly odometer point:", failed);
}

export type FuelEntryInput = {
  vehicleId: string;
  periodMonth: string;
  odometer: number;
  liters: number;
  comment?: string;
};

export async function addFuelEntry(input: FuelEntryInput) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  await assertOwned(supabase, "vehicles", input.vehicleId, session.organization!.id, "vehicle_not_found");
  const { error } = await supabase.from("fuel_entries").insert({
    organization_id: session.organization!.id,
    vehicle_id: input.vehicleId,
    period_month: firstOfMonth(input.periodMonth),
    odometer: input.odometer,
    liters: input.liters,
    recorded_by: session.userId,
    comment: input.comment ?? "",
  });
  if (error) throw new Error(error.message);
  await journalMonthlyOdometer(supabase, {
    orgId: session.organization!.id,
    vehicleId: input.vehicleId,
    odometer: input.odometer,
    periodMonth: input.periodMonth,
    tz: session.organization!.timezone,
    userId: session.userId,
  });
  await trackAction(session, "addFuelEntry", "ok");
  revalidatePath("/fuel", "layout");
  revalidatePath("/fleet", "layout");
}

export async function updateFuelEntry(input: {
  id: string;
  odometer: number;
  liters: number;
  comment?: string;
}) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  // Машину и месяц строка знает сама — читаем до правки, чтобы точка журнала легла
  // на нужный месяц, а не на сегодняшний.
  const { data: before, error: readErr } = await supabase
    .from("fuel_entries")
    .select("vehicle_id, period_month, odometer")
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  const { error } = await supabase
    .from("fuel_entries")
    .update({
      odometer: input.odometer,
      liters: input.liters,
      comment: input.comment ?? "",
    })
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  if (before) {
    // `previous` — прежнее число строки: правка комментария или литров не должна
    // плодить точки с тем же показанием (две точки подряд с одним числом дают
    // «ноль километров за месяц» — готовую находку на пустом месте).
    await journalMonthlyOdometer(supabase, {
      orgId: session.organization!.id,
      vehicleId: before.vehicle_id as string,
      odometer: input.odometer,
      periodMonth: before.period_month as string,
      tz: session.organization!.timezone,
      userId: session.userId,
      previous: before.odometer as number | null,
    });
  }
  revalidatePath("/fuel", "layout");
  revalidatePath("/fleet", "layout");
}

export async function deleteFuelEntry(id: string) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("fuel_entries")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}
