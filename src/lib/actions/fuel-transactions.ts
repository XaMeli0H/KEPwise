// src/lib/actions/fuel-transactions.ts — точечные правки заправки: ручная привязка к машине
// (решение 10), аннулирование строки (решение 15).
// Гард: модуль 'fuel', запись. Второй слой — RLS и страж update 151 (строка выписки неизменна,
// аннулирование не снимается). Клиенту — i18n-коды; сырой текст БД — в лог сервера.
//
// ЗАКРЫТЫЙ МЕСЯЦ НЕ ПРАВЯТ — и отсюда тоже (спек 2026-10-11, решение контролёра 11.10): обе
// правки меняют данные месяца заправки, и в закрытом месяце отвечают `fuelMonthOpenFirst`
// (`fillGate`). Месяц до начала аудита — вне аудита, старые заправки чинят именно здесь.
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
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { halvesForDates, recomputeFindingsQuietly, withNeighbourHalves } from "@/lib/fuel-audit/findings-server";
import { writeVehicleOverride } from "@/lib/fuel-audit/override-server";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { fillGate } from "@/lib/fuel-audit/month-actions";
import { fillsRefusal } from "@/lib/fuel-audit/month-gate-server";
import { isUuid } from "@/lib/fuel-audit/validate";

const NOTE_MAX = 300;

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw refuseEdit(session);
  return session;
}

export async function overrideVehicle(
  txId: string,
  vehicleId: string | null,
  note: string,
): Promise<{ ok: boolean; error?: string; recomputed?: boolean }> {
  const session = await requireFuelEdit();
  // Данные топлива — общие на фирму (спек 2026-10-06): строка лежит под головной организацией.
  const orgId = fuelOrgId(session);
  if (!isUuid(txId)) return { ok: false, error: "notFound" };
  if (vehicleId !== null && !isUuid(vehicleId)) return { ok: false, error: "notFound" };
  const cleanNote = typeof note === "string" ? note.trim().slice(0, NOTE_MAX) : "";
  // Здесь заметка обязательна, как и была: «Указать машину» в аудите пишет служебный ключ
  // сам (`audit:assigned`), а карточка заправки — место, где человек объясняет своими словами.
  if (vehicleId && !cleanNote) return { ok: false, error: "fuelOverrideNoteRequired" };

  // День заправки — из базы: по нему и месяц для ворот, и парк на дату.
  const supabase = await createClient();
  const { data: txDay, error: txErr } = await supabase.from("fuel_transactions").select("occurred_local, voided_at")
    .eq("id", txId).eq("organization_id", orgId).maybeSingle();
  if (txErr) {
    console.error("[fuel-transactions] override: fill read:", txErr.message);
    return { ok: false, error: "error" };
  }
  if (typeof txDay?.occurred_local !== "string") return { ok: false, error: "notFound" };
  // Аннулированную заправку не привязывают («этой строки не было»). Запись ниже отказала бы
  // тем же кодом, но уже ПОСЛЕ ворот — а ворота у месяца, закрытого с хвостами, пишут в журнал
  // «открыт снова»: отказ без правки оставил бы в журнале событие ни о чём.
  if (txDay.voided_at) return { ok: false, error: "fuelAlreadyVoided" };
  // Привязка и её снятие — правка месяца заправки: закрытый месяц сначала открывают.
  const gate = await fillsRefusal(session, [txDay.occurred_local], fillGate);
  if (gate) return { ok: false, error: gate };

  if (vehicleId) {
    // Машина — из парка КОМПАНИИ (201): выписку фирмы разбирают в одной локации, а машина
    // может стоять в депо. Тот же список, что у формы (`fuel_company_vehicles`), — он же
    // отсекает архивные: привязка к архивной спрятала бы заправку из сумм так же, как
    // отсутствие привязки. Машина чужой фирмы в списке не бывает. Право в функции
    // проверяется по ЛОКАЦИИ, где человек работает, — поэтому p_org — она, а не голова.
    // Машины, ушедшие в архив ПОСЛЕ даты заправки, тоже годятся (230, решение 4 прогулки):
    // сентябрь сверяют в октябре, машину к тому времени могли вернуть в лизинг.
    const on = txDay.occurred_local.slice(0, 10);
    const { data: fleet, error } = await supabase.rpc("fuel_company_vehicles", { p_org: session.organization.id, p_on: on });
    if (error) {
      console.error("[fuel-transactions] vehicle read:", error.message);
      return { ok: false, error: "error" };
    }
    const known = Array.isArray(fleet) && (fleet as { id: string }[]).some((v) => v.id === vehicleId);
    if (!known) return { ok: false, error: "notFound" };
  }

  // Запись, журнал, откат при провале журнала и пересчёт — общая сердцевина с «Указать
  // машину» в аудите (override-server.ts): один путь записи одной колонки.
  const r = await writeVehicleOverride(session, orgId, [txId], vehicleId, cleanNote);
  if (!r.ok) {
    // «Строки нет» и «уже аннулирована» — ответ, а не сбой; в статистику идут только сбои.
    if (r.error === "error") await trackAction(session, "overrideFuelVehicle", errorResult("write"));
    return { ok: false, error: r.error };
  }
  await trackAction(session, "overrideFuelVehicle", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, recomputed: r.recomputed };
}

export async function voidTransaction(txId: string, reason: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireFuelEdit();
  // Заправки — общие на фирму (спек 2026-10-06): лежат под головной организацией.
  const orgId = fuelOrgId(session);
  if (!isUuid(txId)) return { ok: false, error: "notFound" };
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, NOTE_MAX) : "";
  if (!cleanReason) return { ok: false, error: "fuelVoidReasonRequired" };
  const supabase = await createClient();

  // Месяц заправки — до записи: аннулирование убирает строку из сумм и находок месяца, и в
  // закрытом месяце это правка, которую сначала разрешают «Открыть снова».
  const { data: before, error: readErr } = await supabase.from("fuel_transactions").select("occurred_local, voided_at")
    .eq("id", txId).eq("organization_id", orgId).maybeSingle();
  if (readErr) {
    console.error("[fuel-transactions] void: fill read:", readErr.message);
    return { ok: false, error: "error" };
  }
  if (typeof before?.occurred_local !== "string") return { ok: false, error: "notFound" };
  if (before.voided_at) return { ok: false, error: "fuelAlreadyVoided" };
  const gate = await fillsRefusal(session, [before.occurred_local], fillGate);
  if (gate) return { ok: false, error: gate };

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
      // Журнал — в локации человека: RLS audit_log пускает вставку только в свою организацию.
      organizationId: session.organization.id, actorId: session.userId, entityType: "fuel_transaction", entityId: txId,
      action: "voided", payload: { reason: cleanReason },
    });
  } catch (e) {
    // Аннулирование уже записано на строке неснимаемо (кто, когда, почему) — не отменяем.
    console.error("[fuel-transactions] void audit failed (void kept, recorded on row):", txId, e);
  }
  // Для правил этой строки больше нет (решение 15): её находки уходят в resolved_gone, а
  // соседние по карте и по машине считаются уже без неё.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "fuel-transactions: void", {
    halves: withNeighbourHalves(halvesForDates([data[0].occurred_local as string])),
  });
  await trackAction(session, "voidFuelTransaction", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
