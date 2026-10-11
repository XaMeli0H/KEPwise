// src/lib/fuel-audit/override-server.ts — запись ручной привязки заправки к машине пачкой.
//
// Общая сердцевина двух входов: «Привязать к машине» на карточке заправки (одна строка,
// `overrideVehicle`) и «Указать машину» в аудите (одна строка или все строки находки,
// спек 2026-10-06, B3). Раньше логика жила внутри `overrideVehicle` на одну строку; два
// разных пути записи одной колонки разошлись бы в журнале и откате при первой правке.
//
// НЕ server action и не "use server": гард прав и проверку машины делает вызывающее действие.
// Будь эта функция в файле действий, её можно было бы позвать из браузера в обход гарда.
//
// Правила записи — прежние (решение 10, ночной аудит 27.09):
//   • ручная привязка перезаписываема, поэтому без события в журнале не остаётся: событие
//     не записалось — правку этой строки откатываем (и только свою, не чужую свежую);
//   • аннулированная строка не привязывается и не отвязывается;
//   • у пачки ОДИН момент `override_at` — по нему (с автором, заметкой и машиной) «Отменить»
//     узнаёт ровно эту пачку.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { recordAuditEvent } from "@/lib/audit/log";
import { recomputeTransactions } from "./recompute-server";
import { halvesForDates, recomputeFindingsQuietly, withNeighbourHalves } from "./findings-server";
import { inBatch, type OverrideBatch } from "./finding-details";
import type { OrgSessionContext } from "@/lib/auth/session";

/** id в одном `.in(...)`: адрес PostgREST не резиновый. */
const IDS_PER_QUERY = 150;

type Before = {
  id: string;
  vehicle_id: string | null;
  vehicle_override_id: string | null;
  override_note: string;
  override_by: string | null;
  override_at: string | null;
  voided_at: string | null;
  occurred_local: string;
};

export type OverrideWriteResult = {
  ok: boolean;
  error?: string;
  /** Пересчёт привязки и цены прошёл без сбоев (иначе нетто может отстать — экран покажет «Повторить»). */
  recomputed?: boolean;
  /** Сколько строк реально изменено и записано в журнал. */
  changed: number;
  /** Момент пачки — общий `override_at`; у снятия — null. */
  at: string | null;
};

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Привязать строки `txIds` к машине `vehicleId` (или снять привязку при `null`).
 *
 * `only` — снимать ТОЛЬКО строки этой пачки (отмена из аудита): строку, которую после пачки
 * перепривязали иначе, отмена не трогает. Проверка повторена и в самом UPDATE — между чтением
 * и записью строку мог перепривязать коллега.
 *
 * Возвращает число изменённых строк. Ноль при непустом запросе — `fuelAlreadyVoided`
 * (одна строка, как и раньше) или `notFound`.
 */
export async function writeVehicleOverride(
  session: OrgSessionContext,
  orgId: string,
  txIds: readonly string[],
  vehicleId: string | null,
  note: string,
  only: Pick<OverrideBatch, "by" | "at" | "note" | "vehicleId"> | null = null,
): Promise<OverrideWriteResult> {
  const ids = [...new Set(txIds)];
  if (ids.length === 0) return { ok: false, error: "notFound", changed: 0, at: null };
  const supabase = await createClient();
  const tz = session.organization.timezone;

  const before: Before[] = [];
  for (const part of chunks(ids, IDS_PER_QUERY)) {
    const { data, error } = await readAll<Before>((from, to) =>
      supabase.from("fuel_transactions")
        .select("id, vehicle_id, vehicle_override_id, override_note, override_by, override_at, voided_at, occurred_local")
        .eq("organization_id", orgId).in("id", part).order("id").range(from, to));
    if (error) {
      console.error("[fuel-transactions] override read:", error.message);
      return { ok: false, error: "error", changed: 0, at: null };
    }
    before.push(...data);
  }
  if (before.length === 0) return { ok: false, error: "notFound", changed: 0, at: null };
  // Аннулированная строка вне сумм и правил — привязывать её бессмысленно.
  const live = before.filter((b) => !b.voided_at && (!only || inBatch(b, only)));
  if (live.length === 0) {
    return { ok: false, error: only ? "auditUndoGone" : "fuelAlreadyVoided", changed: 0, at: null };
  }

  const at = vehicleId ? new Date().toISOString() : null;
  const patch = {
    vehicle_override_id: vehicleId,
    override_note: vehicleId ? note : "",
    override_by: vehicleId ? session.userId : null,
    override_at: at,
  };
  const updated = new Set<string>();
  for (const part of chunks(live.map((b) => b.id), IDS_PER_QUERY)) {
    let q = supabase.from("fuel_transactions").update(patch)
      .eq("organization_id", orgId).in("id", part).is("voided_at", null);
    if (only) {
      q = q.eq("vehicle_override_id", only.vehicleId).eq("override_by", only.by)
        .eq("override_at", only.at).eq("override_note", only.note);
    }
    const { data, error } = await q.select("id");
    if (error) {
      console.error("[fuel-transactions] override:", error.message);
      // Часть пачки могла уже записаться — её журнал ниже всё равно пишем.
      if (updated.size === 0) return { ok: false, error: "error", changed: 0, at: null };
      break;
    }
    for (const row of data ?? []) updated.add(row.id as string);
  }
  // Строки аннулировали или перепривязали между чтением и записью (или отказ RLS).
  if (updated.size === 0) {
    return { ok: false, error: only ? "auditUndoGone" : "fuelAlreadyVoided", changed: 0, at: null };
  }
  const changed = live.filter((b) => updated.has(b.id));

  // Событие на КАЖДУЮ строку, в той же форме, что и раньше у одиночной привязки: журнал
  // читают по заправке, и пачка в нём — просто несколько строк с одним моментом.
  // Событие пишется в локации, где человек действует, а не под головной: вставку в audit_log
  // RLS пускает только в свою организацию, а человек депо в головной может не состоять —
  // журнал отказал бы, и каждая привязка откатывалась бы.
  const audits = await Promise.allSettled(changed.map((b) => recordAuditEvent({
    organizationId: session.organization.id, actorId: session.userId, entityType: "fuel_transaction", entityId: b.id,
    action: vehicleId ? "vehicle_overridden" : "vehicle_override_cleared",
    payload: {
      from: b.vehicle_override_id ?? b.vehicle_id,
      from_override: b.vehicle_override_id, from_note: b.override_note,
      to: vehicleId, note: vehicleId ? note : "",
      ...(at ? { batch_at: at } : {}),
    },
  })));
  const unaudited = changed.filter((_, i) => audits[i].status === "rejected");
  for (const [i, b] of changed.entries()) {
    const a = audits[i];
    if (a.status === "rejected") console.error("[fuel-transactions] override audit failed, reverting:", b.id, a.reason);
  }
  for (const b of unaudited) {
    // Откат — только своей правки: если между записью и журналом кто-то привязал строку заново,
    // его привязка останется (она со своим событием), а не будет затёрта нашим откатом.
    const revert = supabase.from("fuel_transactions").update({
      vehicle_override_id: b.vehicle_override_id, override_note: b.override_note,
      override_by: b.override_by, override_at: b.override_at,
    }).eq("id", b.id).eq("organization_id", orgId);
    // Узнаём ровно нашу запись: при установке — наш автор, наша машина и наш момент, при
    // снятии — пустая привязка без автора (то, что записали мы).
    const { data: reverted, error: revErr } = await (vehicleId
      ? revert.eq("override_by", session.userId).eq("vehicle_override_id", vehicleId).eq("override_at", at as string)
      : revert.is("override_by", null).is("vehicle_override_id", null)).select("id");
    if (revErr || !reverted?.length) {
      console.error("[fuel-transactions] override revert failed, unaudited override left:", b.id, revErr?.message ?? "0 rows");
    }
  }
  const kept = changed.filter((b) => !unaudited.includes(b));

  let recomputed = kept.length === 0;
  if (kept.length > 0) {
    try {
      const { failed } = await recomputeTransactions(orgId, tz, { ids: kept.map((b) => b.id) });
      recomputed = failed === 0;
    } catch (e) {
      console.error("[fuel-transactions] recompute after override:", e);
    }
    // Машина у строк сменилась: правила по машине (бак, статус, расход) и «без привязки»
    // считаются заново — только в половинах счёта этих заправок и соседних.
    await recomputeFindingsQuietly(orgId, tz, "fuel-transactions: override", {
      halves: withNeighbourHalves(halvesForDates(kept.map((b) => b.occurred_local))),
    });
  }
  if (unaudited.length > 0) return { ok: false, error: "error", recomputed, changed: kept.length, at };
  return { ok: true, recomputed, changed: kept.length, at };
}
