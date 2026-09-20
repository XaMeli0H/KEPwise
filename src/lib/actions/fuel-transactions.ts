// src/lib/actions/fuel-transactions.ts — точечные правки заправки: ручная привязка к машине
// (решение 10), аннулирование строки (решение 15), короткое имя станции.
// Гард: модуль 'fuel', запись. Второй слой — RLS и страж update 151 (строка выписки неизменна,
// аннулирование не снимается). Клиенту — i18n-коды; сырой текст БД — в лог сервера.
//
// Журнал audit_log: recordAuditEvent кидает при провале записи.
// - Ручная привязка на самой строке перезаписываема (прежнюю привязку следующая сотрёт), поэтому
//   без события в журнале она не остаётся: при провале журнала правку откатываем.
// - Аннулирование неснимаемо и само хранит кто/когда/почему (voided_by/at/void_reason), поэтому
//   провал журнала его не отменяет: пишем в лог сервера и возвращаем ok.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { isUuid } from "@/lib/fuel-audit/validate";

const SHORT_NAME_MAX = 40;
const NOTE_MAX = 300;

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

export async function setStationShortName(id: string, shortName: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelEdit();
  if (!isUuid(id)) return { ok: false, error: "notFound" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_stations")
    .update({ short_name: typeof shortName === "string" ? shortName.trim().slice(0, SHORT_NAME_MAX) : "" })
    .eq("id", id).eq("organization_id", session.organization.id).select("id");
  if (error) {
    console.error("[fuel-transactions] station short name:", error.message);
    return { ok: false, error: "error" };
  }
  if (!data?.length) {
    await trackAction(session, "setFuelStationShortName", errorResult("notFound"));
    return { ok: false, error: "notFound" };
  }
  await trackAction(session, "setFuelStationShortName", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export async function overrideVehicle(
  txId: string,
  vehicleId: string | null,
  note: string,
): Promise<{ ok: boolean; error?: string; recomputed?: boolean }> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (!isUuid(txId)) return { ok: false, error: "notFound" };
  if (vehicleId !== null && !isUuid(vehicleId)) return { ok: false, error: "notFound" };
  const cleanNote = typeof note === "string" ? note.trim().slice(0, NOTE_MAX) : "";
  if (vehicleId && !cleanNote) return { ok: false, error: "fuelOverrideNoteRequired" };
  const supabase = await createClient();

  if (vehicleId) {
    // Архивная машина привязку не принимает: её нет ни в списках, ни в отчётах — привязка к ней
    // спрятала бы заправку из сумм так же, как отсутствие привязки.
    const { data: vehicle, error } = await supabase.from("vehicles").select("id, is_archived")
      .eq("id", vehicleId).eq("organization_id", orgId).maybeSingle();
    if (error) {
      console.error("[fuel-transactions] vehicle read:", error.message);
      return { ok: false, error: "error" };
    }
    if (!vehicle || vehicle.is_archived) return { ok: false, error: "notFound" };
  }

  const { data: before, error: readErr } = await supabase.from("fuel_transactions")
    .select("id, vehicle_id, vehicle_override_id, override_note, override_by, override_at, voided_at, occurred_local")
    .eq("id", txId).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-transactions] override read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (!before) return { ok: false, error: "notFound" };
  // Аннулированная строка вне сумм и правил — привязывать её бессмысленно.
  if (before.voided_at) return { ok: false, error: "fuelAlreadyVoided" };

  const { data, error } = await supabase.from("fuel_transactions").update({
    vehicle_override_id: vehicleId,
    override_note: vehicleId ? cleanNote : "",
    override_by: vehicleId ? session.userId : null,
    override_at: vehicleId ? new Date().toISOString() : null,
  }).eq("id", txId).eq("organization_id", orgId).is("voided_at", null).select("id");
  if (error) {
    console.error("[fuel-transactions] override:", error.message);
    await trackAction(session, "overrideFuelVehicle", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  // Строку аннулировали между чтением и записью (или отказ RLS).
  if (!data?.length) return { ok: false, error: "fuelAlreadyVoided" };

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId, entityType: "fuel_transaction", entityId: txId,
      action: vehicleId ? "vehicle_overridden" : "vehicle_override_cleared",
      payload: {
        from: before.vehicle_override_id ?? before.vehicle_id,
        from_override: before.vehicle_override_id, from_note: before.override_note,
        to: vehicleId, note: vehicleId ? cleanNote : "",
      },
    });
  } catch (e) {
    console.error("[fuel-transactions] override audit failed, reverting:", txId, e);
    // Откат — только своей правки: если между записью и журналом кто-то привязал строку заново,
    // его привязка останется (она со своим событием), а не будет затёрта нашим откатом.
    const revert = supabase.from("fuel_transactions").update({
      vehicle_override_id: before.vehicle_override_id, override_note: before.override_note,
      override_by: before.override_by, override_at: before.override_at,
    }).eq("id", txId).eq("organization_id", orgId);
    // Узнаём ровно нашу запись: при установке — наш автор и наша машина, при снятии — пустая
    // привязка без автора (то, что записали мы). Иначе откат затёр бы чужую свежую привязку.
    const { data: reverted, error: revErr } = await (vehicleId
      ? revert.eq("override_by", session.userId).eq("vehicle_override_id", vehicleId)
      : revert.is("override_by", null).is("vehicle_override_id", null)).select("id");
    if (revErr || !reverted?.length) {
      console.error("[fuel-transactions] override revert failed, unaudited override left:", txId, revErr?.message ?? "0 rows");
    }
    await trackAction(session, "overrideFuelVehicle", errorResult("audit"));
    return { ok: false, error: "error" };
  }

  let recomputed = false;
  try {
    const { failed } = await recomputeTransactions(orgId, session.organization.timezone, { ids: [txId] });
    recomputed = failed === 0;
  } catch (e) {
    console.error("[fuel-transactions] recompute after override:", e);
  }
  // Машина у строки сменилась: правила по машине (бак, статус, расход) считаются заново —
  // только в половине счёта этой заправки.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-transactions: override", {
    halves: halvesForDates([before.occurred_local as string]),
  });
  await trackAction(session, "overrideFuelVehicle", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed };
}

export async function voidTransaction(txId: string, reason: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (!isUuid(txId)) return { ok: false, error: "notFound" };
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, NOTE_MAX) : "";
  if (!cleanReason) return { ok: false, error: "fuelVoidReasonRequired" };
  const supabase = await createClient();

  const { data, error } = await supabase.from("fuel_transactions")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: cleanReason })
    .eq("id", txId).eq("organization_id", orgId).is("voided_at", null).select("id, occurred_local");
  if (error) {
    console.error("[fuel-transactions] void:", error.message);
    await trackAction(session, "voidFuelTransaction", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  if (!data?.length) {
    // Ноль строк: уже аннулирована — или строки нет вовсе / чужая. Различаем, чтобы не врать.
    const { data: exists } = await supabase.from("fuel_transactions").select("id")
      .eq("id", txId).eq("organization_id", orgId).maybeSingle();
    return { ok: false, error: exists ? "fuelAlreadyVoided" : "notFound" };
  }

  try {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId, entityType: "fuel_transaction", entityId: txId,
      action: "voided", payload: { reason: cleanReason },
    });
  } catch (e) {
    // Аннулирование уже записано на строке неснимаемо (кто, когда, почему) — не отменяем.
    console.error("[fuel-transactions] void audit failed (void kept, recorded on row):", txId, e);
  }
  // Для правил этой строки больше нет (решение 15): её находки уходят в resolved_gone, а
  // соседние по карте и по машине считаются уже без неё.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-transactions: void", {
    halves: halvesForDates([data[0].occurred_local as string]),
  });
  await trackAction(session, "voidFuelTransaction", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
