// src/lib/actions/dfz.ts — Digitaler Fahrzeugschein (i-Kfz-App, 283): учёт цифрового
// оригинала на машину и копий у водителей. Спек: docs/superpowers/specs/2026-11-05-ikfz-dfz-design.md
// (§5 инварианты, §8 действия, §13 право).
//
// Гард: модуль 'fleet' (как акты передачи). Журнал append-only: клиент только вставляет
// «человеческие» строки, отмена и системные строки — RPC 283. Правила переходов — чистые
// функции src/lib/dfz/rules.ts; здесь только чтение журнала, проверка и запись.
// Журнал — источник правды: состояние `vehicle_dfz` пишется тем, что даёт stateFromEvents
// по журналу с новой строкой, — так же, как пересчитывает SQL после отмены.
"use server";

import { revalidatePath } from "next/cache";
import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, refuseEdit } from "@/lib/auth/session";
import { fleetEditOrgIds } from "@/lib/dfz/edit-scope";
import { assertOwned } from "./ownership";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { copiesAfter, currentCopies, lastAnyDate, lastDateForPair, lastOriginalDate, stateFromEvents } from "@/lib/dfz/copies";
import {
  canActivate,
  canConfirm,
  canDiscardQr,
  canInvalidate,
  canIssue,
  canMarkQr,
  canRevoke,
  canWaive,
  notBefore,
  reliefUntilError,
} from "@/lib/dfz/rules";
import type { DfzEventKind, SessionContext, VehicleDfzEvent } from "@/types/database";

type Res = { ok: true } | { ok: false; error: string };
type Db = Awaited<ReturnType<typeof createClient>>;

const NOTE_MAX = 500;
/** Массовые действия списка: не больше машин за раз (одна выборка = одна страница списка). */
const MANY_MAX = 200;

async function requireFleetAccess() {
  const session = await getSessionContext();
  // Платформенный админ работает в активной орг без собственного членства — требуем только орг.
  if (!session?.organization) {
    throw new ActionError("Unauthorized");
  }
  if (!canEditModule(session, "fleet")) {
    throw refuseEdit(session);
  }
  return session;
}

/** Дата записи: формат и не позже завтрашнего дня по часовому поясу фирмы (как cards.ts). */
function futureDateError(on: string, session: SessionContext): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return "errDateInFuture";
  const today = todayIn(session.organization!.timezone);
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 1);
  return on > limit.toISOString().slice(0, 10) ? "errDateInFuture" : null;
}

/** Журнал машины целиком (растущая таблица — только readAll). */
async function loadEvents(supabase: Db, orgId: string, vehicleId: string): Promise<VehicleDfzEvent[] | null> {
  const { data, error } = await readAll<VehicleDfzEvent>((from, to) =>
    supabase
      .from("vehicle_dfz_events")
      .select("*")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .order("occurred_on")
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  if (error) {
    console.error("[dfz] events read:", error.message);
    return null;
  }
  return data;
}

/** Сотрудник этой организации (как список водителей на карточке машины); null — не найден. */
async function loadEmployee(
  supabase: Db,
  orgId: string,
  employeeId: string,
): Promise<{ id: string; archived_at: string | null } | null> {
  const { data } = await supabase
    .from("employees")
    .select("id, archived_at")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  return (data as { id: string; archived_at: string | null } | null) ?? null;
}

type NewEvent = {
  kind: DfzEventKind;
  on: string;
  employeeId?: string | null;
  linkSent?: boolean;
  reliefUntil?: string | null;
  handoverId?: string | null;
  note?: string;
};

/** Вставка «человеческой» строки журнала; возвращает строку или ключ ошибки. */
async function insertEvent(
  supabase: Db,
  session: SessionContext,
  vehicleId: string,
  e: NewEvent,
): Promise<{ row: VehicleDfzEvent } | { error: string }> {
  const payload: Record<string, unknown> = {
    organization_id: session.organization!.id,
    vehicle_id: vehicleId,
    kind: e.kind,
    employee_id: e.employeeId ?? null,
    occurred_on: e.on,
    link_sent: e.linkSent ?? false,
    handover_id: e.handoverId ?? null,
    note: e.note?.trim() ?? "",
    source: "human",
    recorded_by: session.userId,
  };
  // Срок подмены пишем только когда он задан — иначе колонка берёт умолчание схемы.
  if (e.reliefUntil) payload.relief_until = e.reliefUntil;
  const { data, error } = await supabase.from("vehicle_dfz_events").insert(payload).select("*").single();
  if (error || !data) {
    // Триггер принадлежности (283): сотрудник другой компании / акт другой машины.
    if (error?.message.includes("employee_other_company")) return { error: "errEmployeeNotFound" };
    if (error?.message.includes("handover_other_vehicle")) return { error: "notFound" };
    console.error("[dfz] event insert:", error?.message ?? "no row");
    return { error: "error" };
  }
  return { row: data as VehicleDfzEvent };
}

/**
 * Состояние машины — из журнала с новой строкой (зеркало dfz_recompute_state).
 * `.select`: ноль строк без ошибки — отказ политики, его не принимаем за успех.
 */
async function writeState(
  supabase: Db,
  session: SessionContext,
  vehicleId: string,
  events: readonly VehicleDfzEvent[],
  extra: { holder_note?: string } = {},
): Promise<string | null> {
  const s = stateFromEvents(events);
  const { data, error } = await supabase
    .from("vehicle_dfz")
    .upsert(
      {
        vehicle_id: vehicleId,
        organization_id: session.organization!.id,
        state: s.state,
        qr_issued_on: s.qrIssuedOn,
        activated_on: s.activatedOn,
        invalidated_on: s.invalidatedOn,
        updated_by: session.userId,
        ...extra,
      },
      { onConflict: "vehicle_id" },
    )
    .select("vehicle_id");
  if (error || !data?.length) {
    console.error("[dfz] state upsert:", error?.message ?? "0 rows");
    return "error";
  }
  return null;
}

/**
 * Событие оригинала: порядок «сначала журнал, потом состояние». Журнал — правда: если
 * состояние не записалось, следующая отмена или запись его выровняет; обратный порядок
 * оставил бы состояние без события, из которого его можно пересчитать.
 */
async function writeOriginal(
  supabase: Db,
  session: SessionContext,
  vehicleId: string,
  events: readonly VehicleDfzEvent[],
  e: NewEvent,
  extra: { holder_note?: string } = {},
): Promise<Res> {
  const ins = await insertEvent(supabase, session, vehicleId, e);
  if ("error" in ins) return { ok: false, error: ins.error };
  const stateErr = await writeState(supabase, session, vehicleId, [...events, ins.row], extra);
  if (stateErr) return { ok: false, error: stateErr };
  return { ok: true };
}

function revalidateDfz(vehicleId?: string | null, employeeId?: string | null, allEmployees = false) {
  if (vehicleId) revalidatePath(`/fleet/${vehicleId}`);
  if (employeeId) revalidatePath(`/employees/${employeeId}`);
  if (allEmployees) revalidatePath("/employees", "layout");
  revalidatePath("/fleet/dfz");
}

/** Отказы RPC 283 → ключи словаря. */
function rpcErrorKey(message: string): string {
  if (message.includes("already_voided")) return "errDfzAlreadyVoided";
  if (message.includes("before_last")) return "errDfzBeforeLast";
  if (message.includes("void_reason_required")) return "errVoidReasonRequired";
  if (message.includes("note_too_long")) return "errNoteTooLong";
  if (message.includes("not_copy_issued")) return "errDfzNoCopy";
  if (message.includes("copies_exist")) return "errDfzVoidCopiesFirst";
  if (message.includes("forbidden")) return "errNoRightsHere";
  if (message.includes("not_found")) return "notFound";
  return "error";
}

// ── Оригинал ──────────────────────────────────────────────────────────────────

/** «QR-код получен»: из none / invalid / qr_issued (новый взамен просроченного). */
export async function markDfzQrIssued(i: { vehicleId: string; on: string; holderNote?: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await originalAction(session, i.vehicleId, i.on, "qr_issued", (st) => canMarkQr(st), {
    ...(i.holderNote !== undefined ? { holder_note: i.holderNote.trim() } : {}),
  });
  await trackAction(session, "markDfzQrIssued", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** «Отсканирован» / «Уже в приложении»: из none и qr_issued. */
export async function markDfzActivated(i: { vehicleId: string; on: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await originalAction(session, i.vehicleId, i.on, "activated", (st) => canActivate(st));
  await trackAction(session, "markDfzActivated", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** «QR не использован»: qr_issued → none. */
export async function markDfzQrDiscarded(i: { vehicleId: string; on: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await originalAction(session, i.vehicleId, i.on, "qr_discarded", (st) => canDiscardQr(st));
  await trackAction(session, "markDfzQrDiscarded", r.ok ? "ok" : errorResult(r.error));
  return r;
}

async function originalAction(
  session: SessionContext,
  vehicleId: string,
  on: string,
  kind: DfzEventKind,
  rule: (state: ReturnType<typeof stateFromEvents>["state"]) => string | null,
  extra: { holder_note?: string } = {},
): Promise<Res> {
  if (extra.holder_note !== undefined && extra.holder_note.length > NOTE_MAX) {
    return { ok: false, error: "errNoteTooLong" };
  }
  const dateErr = futureDateError(on, session);
  if (dateErr) return { ok: false, error: dateErr };
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", vehicleId, orgId, "vehicle_not_found");
  const events = await loadEvents(supabase, orgId, vehicleId);
  if (!events) return { ok: false, error: "error" };
  const refusal = rule(stateFromEvents(events).state) ?? notBefore(on, lastOriginalDate(events));
  if (refusal) return { ok: false, error: refusal };
  const r = await writeOriginal(supabase, session, vehicleId, events, { kind, on }, extra);
  if (r.ok) revalidateDfz(vehicleId);
  return r;
}

/**
 * «Оригинал удалён / недействителен»: RPC пишет родителя `invalidated`, системные
 * `copy_revoked` по каждому держателю и состояние invalid одной транзакцией.
 */
export async function markDfzInvalidated(i: { vehicleId: string; on: string; note: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res> => {
    const note = (i.note ?? "").trim();
    if (note.length > NOTE_MAX) return { ok: false, error: "errNoteTooLong" };
    const dateErr = futureDateError(i.on, session);
    if (dateErr) return { ok: false, error: dateErr };
    const supabase = await createClient();
    const orgId = session.organization!.id;
    await assertOwned(supabase, "vehicles", i.vehicleId, orgId, "vehicle_not_found");
    const events = await loadEvents(supabase, orgId, i.vehicleId);
    if (!events) return { ok: false, error: "error" };
    // Не раньше последнего события ЛЮБОГО вида: системные copy_revoked пишутся той же датой,
    // и отзыв раньше выдачи оставил бы копию «на руках» при недействительном оригинале.
    const refusal = canInvalidate(stateFromEvents(events).state) ?? notBefore(i.on, lastAnyDate(events));
    if (refusal) return { ok: false, error: refusal };
    const { data, error } = await supabase.rpc("dfz_invalidate_original", {
      p_vehicle: i.vehicleId, p_on: i.on, p_note: note,
    });
    if (error || !data) {
      const key = error ? rpcErrorKey(error.message) : "error";
      if (key === "error") console.error("[dfz] dfz_invalidate_original:", error?.message ?? "no id");
      return { ok: false, error: key };
    }
    revalidateDfz(i.vehicleId, null, true);
    return { ok: true };
  })();
  await trackAction(session, "markDfzInvalidated", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** На каком телефоне оригинал (текст). Состояние не меняет; строки нет — заводит её. */
export async function updateDfzHolderNote(i: { vehicleId: string; holderNote: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res> => {
    const holderNote = (i.holderNote ?? "").trim();
    if (holderNote.length > NOTE_MAX) return { ok: false, error: "errNoteTooLong" };
    const supabase = await createClient();
    const orgId = session.organization!.id;
    await assertOwned(supabase, "vehicles", i.vehicleId, orgId, "vehicle_not_found");
    const events = await loadEvents(supabase, orgId, i.vehicleId);
    if (!events) return { ok: false, error: "error" };
    const err = await writeState(supabase, session, i.vehicleId, events, { holder_note: holderNote });
    if (err) return { ok: false, error: err };
    revalidateDfz(i.vehicleId);
    return { ok: true };
  })();
  await trackAction(session, "updateDfzHolderNote", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/**
 * «Телефон держателя сменился» — на всю область (головная + локации человека, как
 * /fleet/handovers), одной транзакцией RPC. RPC проверяет право по КАЖДОЙ организации
 * списка и при одной без права отказывает целиком, поэтому берём только те, где у
 * человека «Автопарк: изменять» (активная — проверена гардом).
 */
export async function markDfzHolderPhoneChanged(i: { on: string }): Promise<Res & { count?: number }> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res & { count?: number }> => {
    const dateErr = futureDateError(i.on, session);
    if (dateErr) return { ok: false, error: dateErr };
    const orgIds = fleetEditOrgIds(session);
    const supabase = await createClient();
    // Задним числом нельзя (ревью): по каждой затронутой машине — не раньше её последнего
    // неотменённого события, иначе системный отзыв встанет до выдачи копии. RPC
    // проверяет то же самое внутри транзакции (before_last) — здесь отказ до записи.
    const { data: states, error: stErr } = await readAll<{ vehicle_id: string }>((from, to) =>
      supabase
        .from("vehicle_dfz")
        .select("vehicle_id")
        .in("organization_id", orgIds)
        .in("state", ["active", "qr_issued"])
        .order("vehicle_id")
        .range(from, to),
    );
    if (stErr) {
      console.error("[dfz] phone change states:", stErr.message);
      return { ok: false, error: "error" };
    }
    const vehicleIds = states.map((v) => v.vehicle_id);
    for (let k = 0; k < vehicleIds.length; k += 200) {
      const { data: later, error: lErr } = await supabase
        .from("vehicle_dfz_events")
        .select("id")
        .in("organization_id", orgIds)
        .in("vehicle_id", vehicleIds.slice(k, k + 200))
        .is("voided_at", null)
        .gt("occurred_on", i.on)
        .limit(1);
      if (lErr) {
        console.error("[dfz] phone change dates:", lErr.message);
        return { ok: false, error: "error" };
      }
      if (later?.length) return { ok: false, error: "errDfzBeforeLast" };
    }
    const { data, error } = await supabase.rpc("dfz_holder_phone_changed", { p_orgs: orgIds, p_on: i.on });
    if (error) {
      const key = rpcErrorKey(error.message);
      if (key === "error") console.error("[dfz] dfz_holder_phone_changed:", error.message);
      return { ok: false, error: key };
    }
    revalidatePath("/fleet", "layout");
    revalidatePath("/employees", "layout");
    return { ok: true, count: typeof data === "number" ? data : 0 };
  })();
  await trackAction(session, "markDfzHolderPhoneChanged", r.ok ? "ok" : errorResult(r.error));
  return r;
}

// ── Копии ─────────────────────────────────────────────────────────────────────

/**
 * Журнал машины для действия с копией; ключ ошибки или события. Сотрудника здесь НЕ ищем:
 * после переезда машины в другую локацию (move_vehicle_to_location) держатель копии остаётся
 * сотрудником прежней локации, и отозвать / подтвердить / «без приложения» ему надо отсюда.
 * Законность пары доказывают журнал (копия этой пары на этой машине) и триггер 283
 * vehicle_dfz_events_tenant_refs (сотрудник той же компании). Сотрудник активной
 * организации нужен только для выдачи — её проверяет issueDfzCopy сам.
 */
async function copyContext(
  supabase: Db,
  session: SessionContext,
  vehicleId: string,
  on: string,
): Promise<{ error: string } | { events: VehicleDfzEvent[] }> {
  const dateErr = futureDateError(on, session);
  if (dateErr) return { error: dateErr };
  const orgId = session.organization!.id;
  await assertOwned(supabase, "vehicles", vehicleId, orgId, "vehicle_not_found");
  const events = await loadEvents(supabase, orgId, vehicleId);
  if (!events) return { error: "error" };
  return { events };
}

/**
 * «Выдать копию»: оригинал в приложении, сотрудник не в архиве, копии у него нет, дата не
 * раньше последней записи по паре. Ссылка i-Kfz в базу не пишется (§13).
 */
export async function issueDfzCopy(i: {
  vehicleId: string;
  employeeId: string;
  on: string;
  linkSent: boolean;
  reliefUntil?: string | null;
  handoverId?: string | null;
}): Promise<Res & { eventId?: string }> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res & { eventId?: string }> => {
    const reliefErr = reliefUntilError(i.reliefUntil, i.on);
    if (reliefErr) return { ok: false, error: reliefErr };
    const supabase = await createClient();
    const ctx = await copyContext(supabase, session, i.vehicleId, i.on);
    if ("error" in ctx) return { ok: false, error: ctx.error };
    // Выдают только сотруднику активной организации (как список водителей в шторке).
    const employee = await loadEmployee(supabase, session.organization!.id, i.employeeId);
    if (!employee) return { ok: false, error: "errEmployeeNotFound" };
    const refusal = canIssue({
      state: stateFromEvents(ctx.events).state,
      copies: currentCopies(ctx.events),
      employeeId: i.employeeId,
      employeeArchived: !!employee.archived_at,
      on: i.on,
      lastPairDate: lastDateForPair(ctx.events, i.employeeId),
      lastOriginalDate: lastOriginalDate(ctx.events),
    });
    if (refusal) return { ok: false, error: refusal };
    const ins = await insertEvent(supabase, session, i.vehicleId, {
      kind: "copy_issued",
      on: i.on,
      employeeId: i.employeeId,
      linkSent: i.linkSent,
      reliefUntil: i.reliefUntil ?? null,
      handoverId: i.handoverId ?? null,
    });
    if ("error" in ins) return { ok: false, error: ins.error };
    revalidateDfz(i.vehicleId, i.employeeId);
    return { ok: true, eventId: ins.row.id };
  })();
  await trackAction(session, "issueDfzCopy", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** «Водитель получил»: copy_confirmed у ждущей копии. */
export async function confirmDfzCopy(i: { vehicleId: string; employeeId: string; on: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await copyAction(session, i.vehicleId, i.employeeId, i.on, "copy_confirmed", (copies) =>
    canConfirm(copies, i.employeeId),
  );
  await trackAction(session, "confirmDfzCopy", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** «Отозвать»: copy_revoked у копии на руках. Сам отзыв — в i-Kfz-App; KEPwise отмечает. */
export async function revokeDfzCopy(i: {
  vehicleId: string;
  employeeId: string;
  on: string;
  note?: string;
  handoverId?: string | null;
}): Promise<Res> {
  const session = await requireFleetAccess();
  const note = (i.note ?? "").trim();
  const r =
    note.length > NOTE_MAX
      ? ({ ok: false, error: "errNoteTooLong" } as const)
      : await copyAction(session, i.vehicleId, i.employeeId, i.on, "copy_revoked", (copies) =>
          canRevoke(copies, i.employeeId), { note, handoverId: i.handoverId ?? null });
  await trackAction(session, "revokeDfzCopy", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/** «Без приложения»: пара без копии, напоминание по ней молчит. Повтор — без новой строки. */
export async function waiveDfzCopy(i: { vehicleId: string; employeeId: string; on: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await copyAction(session, i.vehicleId, i.employeeId, i.on, "copy_waived", (copies) =>
    canWaive(copies, i.employeeId), {}, true);
  await trackAction(session, "waiveDfzCopy", r.ok ? "ok" : errorResult(r.error));
  return r;
}

async function copyAction(
  session: SessionContext,
  vehicleId: string,
  employeeId: string,
  on: string,
  kind: DfzEventKind,
  rule: (copies: ReturnType<typeof currentCopies>) => string | null,
  extra: { note?: string; handoverId?: string | null } = {},
  skipIfWaived = false,
): Promise<Res> {
  const supabase = await createClient();
  const ctx = await copyContext(supabase, session, vehicleId, on);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const copies = currentCopies(ctx.events);
  const refusal = rule(copies) ?? notBefore(on, lastDateForPair(ctx.events, employeeId));
  if (refusal) return { ok: false, error: refusal };
  if (skipIfWaived && copies.some((c) => c.employeeId === employeeId && c.status === "waived")) {
    return { ok: true };
  }
  const ins = await insertEvent(supabase, session, vehicleId, { kind, on, employeeId, ...extra });
  if ("error" in ins) return { ok: false, error: ins.error };
  revalidateDfz(vehicleId, employeeId);
  return { ok: true };
}

/** Событие журнала активной организации (для RPC по id): vehicle/employee для revalidate. */
async function eventOfOrg(
  supabase: Db,
  orgId: string,
  eventId: string,
): Promise<{ vehicle_id: string; employee_id: string | null; kind: DfzEventKind } | null> {
  const { data } = await supabase
    .from("vehicle_dfz_events")
    .select("vehicle_id, employee_id, kind")
    .eq("id", eventId)
    .eq("organization_id", orgId)
    .maybeSingle();
  return (data as { vehicle_id: string; employee_id: string | null; kind: DfzEventKind } | null) ?? null;
}

/** «Отправить ссылку ещё раз»: без новой записи, только link_sent текущей выдачи (RPC). */
export async function markDfzLinkResent(i: { eventId: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res> => {
    const supabase = await createClient();
    const ev = await eventOfOrg(supabase, session.organization!.id, i.eventId);
    if (!ev) return { ok: false, error: "notFound" };
    const { error } = await supabase.rpc("dfz_mark_link_sent", { p_event: i.eventId });
    if (error) {
      const key = rpcErrorKey(error.message);
      if (key === "error") console.error("[dfz] dfz_mark_link_sent:", error.message);
      return { ok: false, error: key };
    }
    revalidateDfz(ev.vehicle_id, ev.employee_id);
    return { ok: true };
  })();
  await trackAction(session, "markDfzLinkResent", r.ok ? "ok" : errorResult(r.error));
  return r;
}

/**
 * «Это ошибка»: RPC отменяет событие и его системных детей и пересчитывает `vehicle_dfz`
 * из неотменённых событий. Возвращает число отменённых строк — ноль значит «ничего не
 * отменено», это не успех.
 */
export async function voidDfzEvent(i: { eventId: string; reason: string }): Promise<Res> {
  const session = await requireFleetAccess();
  const r = await (async (): Promise<Res> => {
    const reason = (i.reason ?? "").trim();
    if (!reason) return { ok: false, error: "errVoidReasonRequired" };
    if (reason.length > NOTE_MAX) return { ok: false, error: "errNoteTooLong" };
    const supabase = await createClient();
    const orgId = session.organization!.id;
    const ev = await eventOfOrg(supabase, orgId, i.eventId);
    if (!ev) return { ok: false, error: "notFound" };
    // Оригинал с живыми копиями после него не отменяем (ревью 283): сначала копии.
    // RPC проверяет то же внутри транзакции (copies_exist) — здесь отказ до вызова.
    if (ev.kind === "activated" || ev.kind === "qr_issued") {
      const events = await loadEvents(supabase, orgId, ev.vehicle_id);
      if (!events) return { ok: false, error: "error" };
      if (copiesAfter(events, i.eventId)) return { ok: false, error: "errDfzVoidCopiesFirst" };
    }
    const { data, error } = await supabase.rpc("void_vehicle_dfz_event", { p_event: i.eventId, p_reason: reason });
    if (error) {
      const key = rpcErrorKey(error.message);
      if (key === "error") console.error("[dfz] void_vehicle_dfz_event:", error.message);
      return { ok: false, error: key };
    }
    if (typeof data !== "number" || data < 1) {
      console.error("[dfz] void_vehicle_dfz_event: 0 rows", i.eventId);
      return { ok: false, error: "errDfzAlreadyVoided" };
    }
    try {
      await recordAuditEvent({
        organizationId: orgId, actorId: session.userId,
        entityType: "vehicle", entityId: ev.vehicle_id,
        action: "dfz_event_voided", payload: { event_id: i.eventId, kind: ev.kind, voided: data, reason },
      });
    } catch (e) {
      console.error("[dfz] void audit:", i.eventId, e);
    }
    // Системные дети (отзыв копий) могли касаться разных сотрудников.
    revalidateDfz(ev.vehicle_id, ev.employee_id, true);
    return { ok: true };
  })();
  await trackAction(session, "voidDfzEvent", r.ok ? "ok" : errorResult(r.error));
  return r;
}

// ── Массовые действия списка /fleet/dfz ────────────────────────────────────────

/**
 * «Уже в приложении» на выбранные машины: `activated`, и при `withCopies` —
 * `copy_confirmed` закреплённому водителю тем же днём (копия у него уже есть — без
 * лавины dfz-missing утром). Те же проверки по каждой машине; отказы собираются.
 * `done` — машины, у которых записан оригинал. Если оригинал записан, а копия водителю — нет
 * (водитель в архиве, отказ вставки), машина входит в `done` И в `skipped` с причиной копии.
 */
export async function activateDfzMany(i: {
  vehicleIds: string[];
  on: string;
  withCopies: boolean;
}): Promise<{ done: number; skipped: { vehicleId: string; error: string }[] }> {
  const session = await requireFleetAccess();
  const skipped: { vehicleId: string; error: string }[] = [];
  let done = 0;
  const ids = [...new Set(i.vehicleIds ?? [])];
  if (ids.length > MANY_MAX) {
    await trackAction(session, "activateDfzMany", errorResult("errDfzTooMany"));
    return { done: 0, skipped: ids.map((vehicleId) => ({ vehicleId, error: "errDfzTooMany" })) };
  }
  const dateErr = futureDateError(i.on, session);
  if (dateErr) {
    const all = { done: 0, skipped: ids.map((vehicleId) => ({ vehicleId, error: dateErr })) };
    await trackAction(session, "activateDfzMany", errorResult(dateErr));
    return all;
  }
  const supabase = await createClient();
  const orgId = session.organization!.id;
  for (const vehicleId of ids) {
    const { data: vehicle } = await supabase
      .from("vehicles")
      .select("id, assigned_employee_id")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!vehicle) {
      skipped.push({ vehicleId, error: "notFound" });
      continue;
    }
    const events = await loadEvents(supabase, orgId, vehicleId);
    if (!events) {
      skipped.push({ vehicleId, error: "error" });
      continue;
    }
    const refusal = canActivate(stateFromEvents(events).state) ?? notBefore(i.on, lastOriginalDate(events));
    if (refusal) {
      skipped.push({ vehicleId, error: refusal });
      continue;
    }
    const r = await writeOriginal(supabase, session, vehicleId, events, { kind: "activated", on: i.on });
    if (!r.ok) {
      skipped.push({ vehicleId, error: r.error });
      continue;
    }
    const driverId = (vehicle as { assigned_employee_id: string | null }).assigned_employee_id;
    if (i.withCopies && driverId) {
      const employee = await loadEmployee(supabase, orgId, driverId);
      const copies = currentCopies(events);
      const mine = copies.find((c) => c.employeeId === driverId);
      // Оригинал уже записан: копию без живого водителя, поверх «без приложения» или задним
      // числом не пишем, а причину отдаём в отчёт («готово N, пропущено M»). Копия уже на
      // руках — то, что и утверждает галочка, писать нечего.
      if (!employee) {
        skipped.push({ vehicleId, error: "errEmployeeNotFound" });
      } else if (employee.archived_at) {
        skipped.push({ vehicleId, error: "errDfzEmployeeArchived" });
      } else if (mine?.status === "waived") {
        skipped.push({ vehicleId, error: "errDfzDriverWaived" });
      } else if (mine) {
        // pending / confirmed — копия уже учтена
      } else if (notBefore(i.on, lastDateForPair(events, driverId))) {
        skipped.push({ vehicleId, error: "errDfzBeforeLast" });
      } else {
        const c = await insertEvent(supabase, session, vehicleId, {
          kind: "copy_confirmed", on: i.on, employeeId: driverId,
        });
        if ("error" in c) skipped.push({ vehicleId, error: c.error });
      }
      revalidatePath(`/employees/${driverId}`);
    }
    revalidatePath(`/fleet/${vehicleId}`);
    done += 1;
  }
  revalidatePath("/fleet/dfz");
  await trackAction(session, "activateDfzMany", skipped.length ? errorResult(skipped[0].error) : "ok");
  return { done, skipped };
}

/**
 * Массовые «QR-код получен» и «Отсканирован» со списка /fleet/dfz (§6.4): по каждой
 * машине — те же проверки, что у одиночного действия; отказы собираются, а не обрывают
 * остальные. Машина не этой организации (локация) — «не найдена», как у одиночного.
 */
async function originalMany(
  session: SessionContext,
  i: { vehicleIds: string[]; on: string },
  kind: DfzEventKind,
  rule: (state: ReturnType<typeof stateFromEvents>["state"]) => string | null,
): Promise<{ done: number; skipped: { vehicleId: string; error: string }[] }> {
  const skipped: { vehicleId: string; error: string }[] = [];
  let done = 0;
  const ids = [...new Set(i.vehicleIds ?? [])];
  if (ids.length > MANY_MAX) return { done: 0, skipped: ids.map((vehicleId) => ({ vehicleId, error: "errDfzTooMany" })) };
  for (const vehicleId of ids) {
    let r: Res;
    try {
      r = await originalAction(session, vehicleId, i.on, kind, rule);
    } catch (e) {
      r = { ok: false, error: e instanceof ActionError ? e.digest : "error" };
    }
    if (r.ok) done += 1;
    else skipped.push({ vehicleId, error: r.error });
  }
  revalidatePath("/fleet/dfz");
  return { done, skipped };
}

export async function markDfzQrIssuedMany(i: { vehicleIds: string[]; on: string }) {
  const session = await requireFleetAccess();
  const r = await originalMany(session, i, "qr_issued", (st) => canMarkQr(st));
  await trackAction(session, "markDfzQrIssuedMany", r.skipped.length ? errorResult(r.skipped[0].error) : "ok");
  return r;
}

export async function markDfzActivatedMany(i: { vehicleIds: string[]; on: string }) {
  const session = await requireFleetAccess();
  const r = await originalMany(session, i, "activated", (st) => canActivate(st));
  await trackAction(session, "markDfzActivatedMany", r.skipped.length ? errorResult(r.skipped[0].error) : "ok");
  return r;
}
