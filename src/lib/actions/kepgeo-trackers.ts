"use server";

// Трекеры фирмы (спек 2026-09-26, этап 6, § 2.5/§ 4): регистрация свободного
// трекера из склада хоста по IMEI, правка паспорта машины, замена железа с
// сохранением `veh_N`, возврат трекера хосту. Живут в «Настройки → Телематика»
// (§ 7), поэтому право — то же, что у настроек подключения (`requireAdmin` в
// telematics.ts: админ или «Телематика: изменять» + биллинг), а не «KEPgeo:
// изменять» — настройки территория админа. Плюс флаг платформы и живое
// подключение KEPgeo у компании; депо трекеров не заводит (подключение у компании).
//
// Каждая запись — строкой журнала команд (183, command "tracker"): `pending`
// сервисным ключом до вызова, исход по id после; не записался журнал — не шлём.
// У регистрации `veh_N` до ответа неизвестен — в `external_id` идёт `imei:<…>`,
// присвоенный номер уходит в `message`. После записи — синк точек (best-effort:
// карта обновляется сразу, а не через минуту) и revalidate экранов.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { finishCommandLog } from "@/lib/telematics/kepgeo-log";
import {
  assertCanWrite,
  canEditModule,
  getSessionContext,
  hasModuleAccess,
  isAdmin,
} from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createKepgeoCall, KepgeoApiError, type KepgeoCall, type KepgeoCallResult } from "@/lib/telematics/kepgeo";
import { toActionError } from "@/lib/telematics/kepgeo-guard";
import {
  cleanPassport,
  freePlateSuggestions,
  limitFromDetail,
  listAfterWrite,
  normalizeImei,
  normalizePlate,
  parseFirmTracker,
  parseFirmVehicles,
  plateTakenBy,
  trackerReasonKey,
  type FirmTracker,
  type FirmTrackerProblem,
} from "@/lib/telematics/kepgeo-trackers";
import { plateKey } from "@/lib/telematics/map";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { syncTankLiters } from "@/lib/telematics/kepgeo-tank-sync";
import { syncOrgPositions } from "@/lib/telematics/positions-sync";
import { parseCreds, trimMessage } from "@/lib/telematics/sync-server";
import type { TelematicsConfig } from "@/lib/telematics/types";
import type { KepgeoCommandOutcome, SessionContext } from "@/types/database";

/** Замена трекера — четыре записи в Traccar подряд; 15 с драйвера мало, 45 с команд много. */
const TRACKER_TIMEOUT_MS = 30_000;

/** Связь трекера с точкой: онлайн и последний контакт — из `vehicle_positions` (183). */
export interface TrackerLiveness {
  online: boolean | null;
  lastUpdateAt: string | null;
  relay: boolean | null;
}

export interface FirmTrackerRow extends FirmTracker {
  live: TrackerLiveness | null;
}

export interface FirmTrackerList {
  trackers: FirmTrackerRow[];
  problems: FirmTrackerProblem[];
  /** Машины фирмы (с депо), чьего номера нет ни на одном трекере — подсказка формы. */
  freePlates: string[];
  /** Все номера автопарка фирмы (с депо) — пометка «такой машины в автопарке нет». */
  fleetPlates: string[];
  /** «Сейчас» сервера на момент списка: «N минут назад» считается от него, а не от загрузки страницы. */
  serverNow: string;
}

/** Исход записи: отказ по правилу — значением, с ключом словаря; всё прочее — исключением. */
export type TrackerWriteResult =
  | {
      ok: true;
      /** null — запись удалась, а свежий список не прочитался (M4): экран держит прежний и просит «Обновить». */
      list: FirmTrackerList | null;
      /** Правка ничего не меняла — провайдеру не писали, «Сохранено» не говорим. */
      unchanged?: boolean;
    }
  | { ok: false; error: string; /** Предел из текста отказа `device-limit`, если Telematic его назвал. */ limit?: number; /** Сырая причина — рядом с общим «KEPgeo отказал». */ reason?: string };

interface TrackerContext {
  session: SessionContext;
  connOrgId: string;
  call: KepgeoCall;
}

/**
 * Гард раздела. `edit` — как `saveTelematicsSettings`: `canEditModule("telematics")`
 * (админ включён) + биллинг, причина отказа — подпиской, если дело в ней.
 * `view` — как страница: админ или право «Телематика» любого уровня; наблюдатель
 * платформы без сессии поддержки список не получает (он тратит окно фирмы).
 */
async function trackerContext(level: "view" | "edit"): Promise<TrackerContext> {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (level === "edit") {
    if (!canEditModule(session, "telematics")) {
      assertCanWrite(session);
      throw new ActionError("Forbidden");
    }
  } else {
    if (!isAdmin(session) && !hasModuleAccess(session, "telematics")) throw new ActionError("Forbidden");
    if (session.observerMode && !session.supportMode) throw new ActionError("Forbidden");
  }
  // Подключение KEPgeo живёт у компании; в депо трекеры не заводят (180).
  if (session.organization.parent_id) throw new ActionError("orgKepgeoDepot");
  const connOrgId = session.organization.id;
  if (!(await kepgeoEnabledFor(connOrgId))) throw new ActionError("telemKepgeoOffByPlatform");
  const { data: conn } = await createAdminClient()
    .from("telematics_connections")
    .select("provider, enabled, config")
    .eq("organization_id", connOrgId)
    .maybeSingle();
  if (!conn || !conn.enabled || conn.provider !== "kepgeo") throw new ActionError("kgErrNotConnected");
  const call = createKepgeoCall(
    (conn.config ?? {}) as TelematicsConfig,
    await parseCreds(connOrgId),
    { userId: session.userId, email: session.email },
    TRACKER_TIMEOUT_MS,
  );
  return { session, connOrgId, call };
}

/** Организации компании: сама и её депо — парк для подсказки, точки для «онлайн». */
async function companyOrgIds(connOrgId: string): Promise<string[]> {
  const { data } = await createAdminClient().rpc("company_org_ids", { p_company: connOrgId });
  return [...new Set([connOrgId, ...((data ?? []) as string[])])];
}

async function buildList(ctx: TrackerContext): Promise<FirmTrackerList> {
  const [r, orgIds] = await Promise.all([ctx.call("GET", "/v1/vehicles"), companyOrgIds(ctx.connOrgId)]);
  if (r.status !== 200) throw new KepgeoApiError(r.status, "/v1/vehicles", r.body);
  const { trackers, problems } = parseFirmVehicles(r.body);
  const admin = createAdminClient();
  const [{ data: vehicles }, { data: points }] = await Promise.all([
    admin.from("vehicles").select("plate_number").in("organization_id", orgIds).eq("is_archived", false),
    trackers.length
      ? admin
          .from("vehicle_positions")
          .select("external_id, online, last_update_at, relay")
          .in("organization_id", orgIds)
          .in("external_id", trackers.map((v) => v.id))
      : Promise.resolve({ data: [] as { external_id: string; online: boolean | null; last_update_at: string | null; relay: boolean | null }[] }),
  ]);
  const fleetPlates = (vehicles ?? []).map((v) => v.plate_number as string).filter(Boolean);
  const liveById = new Map(
    (points ?? []).map((p) => [
      p.external_id as string,
      { online: (p.online as boolean | null) ?? null, lastUpdateAt: (p.last_update_at as string | null) ?? null, relay: (p.relay as boolean | null) ?? null },
    ]),
  );
  return {
    trackers: trackers.map((v) => ({ ...v, live: liveById.get(v.id) ?? null })),
    problems,
    freePlates: freePlateSuggestions(fleetPlates, trackers.map((v) => v.plate)),
    fleetPlates,
    serverNow: new Date().toISOString(),
  };
}

/** Список трекеров фирмы с онлайном из точек и подсказкой номеров. */
export async function listFirmTrackers(): Promise<FirmTrackerList> {
  const ctx = await trackerContext("view");
  try {
    return await buildList(ctx);
  } catch (e) {
    throw toActionError(e);
  }
}

/**
 * Запись с журналом (183): `pending` до вызова, исход после — только по id.
 * `run` возвращает исход и текст; 409 — `refused`, исключение — `error`.
 */
async function logged<T>(
  ctx: TrackerContext,
  entry: { externalId: string; plate: string; vehicleId: string | null },
  run: () => Promise<{ result: T; outcome: KepgeoCommandOutcome; message: string }>,
): Promise<T> {
  const admin = createAdminClient();
  const { data: row, error: insertError } = await admin
    .from("kepgeo_command_log")
    .insert({
      organization_id: ctx.session.organization!.id,
      vehicle_id: entry.vehicleId,
      external_id: entry.externalId,
      plate: entry.plate,
      command: "tracker",
      actor_user_id: ctx.session.userId,
      actor_name: ctx.session.profile?.full_name || ctx.session.email,
    })
    .select("id")
    .single();
  if (insertError || !row) throw new ActionError("kgErrLog");
  // Закрытие проверяет ошибку и число строк (T5): молча `pending` не остаётся.
  const finish = (outcome: KepgeoCommandOutcome, message: string) => finishCommandLog(admin, row.id as string, outcome, message);
  try {
    const { result, outcome, message } = await run();
    await finish(outcome, message);
    return result;
  } catch (e) {
    await finish("error", trimMessage(e));
    throw toActionError(e);
  }
}

/** Машина парка по госномеру — для строки журнала; не нашлась — журнал без машины. */
async function vehicleIdByPlate(ctx: TrackerContext, plate: string): Promise<string | null> {
  const key = plateKey(plate);
  if (!key) return null;
  const orgIds = await companyOrgIds(ctx.connOrgId);
  const { data } = await createAdminClient()
    .from("vehicles")
    .select("id, plate_number")
    .in("organization_id", orgIds)
    .eq("is_archived", false);
  return ((data ?? []).find((v) => plateKey(v.plate_number as string) === key)?.id as string | undefined) ?? null;
}

/** Отказ Telematic (409) → результат для экрана: ключ словаря, предел, сырая причина. */
function refusal(r: KepgeoCallResult): TrackerWriteResult {
  const reason = typeof r.body?.reason === "string" ? r.body.reason : "";
  const key = trackerReasonKey(reason);
  return {
    ok: false,
    error: key,
    ...(key === "kgTrkLimitHit" ? { limit: limitFromDetail(r.body?.detail) ?? undefined } : {}),
    ...(key === "kgTrkRefused" ? { reason: reason || String(r.status) } : {}),
  };
}

/**
 * После записи: точки — сразу (best-effort), экраны — заново. Ни синк, ни
 * чтение списка не должны ронять удавшуюся запись: раньше отказ провайдера на
 * `GET /v1/vehicles` превращал сохранённое в «Ошибка», и человек повторял
 * запись (аудит 27.09, M4). Список не прочитался — `null`, экран оставит
 * прежний и попросит «Обновить».
 */
async function afterWrite(ctx: TrackerContext): Promise<FirmTrackerList | null> {
  try {
    await syncOrgPositions(ctx.connOrgId);
  } catch (e) {
    console.error("[kepgeo trackers] sync after write", e);
  }
  // Трекер встал на машину или сменил номер — объём бака из её карточки едет
  // в KEPgeo сразу (спек 2026-10-12); сшивка после синка точек уже свежая.
  // Сверка сама ничего не бросает: её провал запись трекера не отменяет.
  await syncTankLiters(ctx.connOrgId, { actor: { userId: ctx.session.userId, email: ctx.session.email ?? "" } });
  revalidatePath("/settings/telematics");
  revalidatePath("/kepgeo");
  return listAfterWrite(() => buildList(ctx));
}

function externalId(raw: unknown): string {
  if (typeof raw !== "string" || !raw || raw.length > 64) throw new ActionError("notFound");
  return raw;
}

/**
 * Зарегистрировать трекер фирме: IMEI из склада хоста, госномер обязателен.
 * Лимит (`deviceLimit`) считает Telematic; номер, уже стоящий на другом
 * трекере фирмы, отклоняем сами — карта две машины под одним номером не разведёт.
 */
export async function registerFirmTracker(input: {
  imei: string;
  plate: string;
  name?: string;
  brand?: string;
  model?: string;
}): Promise<TrackerWriteResult> {
  const ctx = await trackerContext("edit");
  const imei = normalizeImei(input?.imei);
  if (!imei) return { ok: false, error: "kgTrkBadImei" };
  const passport = cleanPassport(input ?? {});
  if (typeof passport === "string") return { ok: false, error: passport };

  let current: FirmTracker[];
  try {
    current = (await buildList(ctx)).trackers;
  } catch (e) {
    throw toActionError(e);
  }
  if (plateTakenBy(current, passport.plate)) return { ok: false, error: "kgTrkPlateTaken" };
  if (current.some((v) => v.imei === imei)) return { ok: false, error: "kgTrkImeiBusy" };

  const vehicleId = await vehicleIdByPlate(ctx, passport.plate);
  const result = await logged(ctx, { externalId: `imei:${imei}`, plate: passport.plate, vehicleId }, async () => {
    const r = await ctx.call("POST", "/v1/vehicles", {
      imei,
      plate: passport.plate,
      ...(passport.name ? { name: passport.name } : {}),
      ...(passport.brand ? { brand: passport.brand } : {}),
      ...(passport.model ? { model: passport.model } : {}),
    });
    if (r.status === 409) return { result: refusal(r), outcome: "refused", message: `register ${imei}: ${String(r.body?.reason ?? "")}` };
    if (r.status !== 201 && r.status !== 200) throw new KepgeoApiError(r.status, "/v1/vehicles", r.body);
    const row = parseFirmTracker(r.body);
    return { result: null, outcome: "ok", message: `register ${imei} → ${row?.id ?? "?"} ${passport.plate}` };
  });
  if (result) return result;
  return { ok: true, list: await afterWrite(ctx) };
}

/**
 * Поправить госномер, название, марку, модель; IMEI тут не меняется.
 *
 * Контракт Telematic (`manage.py: edited`, дверь `PUT /v1/vehicles/{id}`):
 * пустое название — отказ `409 bad-passport`, а `null`/пустые марка и модель —
 * «не трогать», стереть их нечем. Поэтому пустые поля не шлём вовсе, а попытку
 * стереть заполненное название, марку или модель отклоняем сами и словами
 * (`kgTrkNoClear`) — иначе экран сказал бы «Сохранено», а в KEPgeo осталось бы
 * прежнее. Правка без изменений провайдеру не уходит (`unchanged`).
 */
export async function updateFirmTracker(
  id: string,
  input: { plate: string; name?: string; brand?: string; model?: string },
): Promise<TrackerWriteResult> {
  const ctx = await trackerContext("edit");
  const vehId = externalId(id);
  const passport = cleanPassport(input ?? {});
  if (typeof passport === "string") return { ok: false, error: passport };

  let list: FirmTrackerList;
  try {
    list = await buildList(ctx);
  } catch (e) {
    throw toActionError(e);
  }
  const current = list.trackers;
  const own = current.find((v) => v.id === vehId);
  if (!own) return { ok: false, error: "kgTrkGone" };
  if (
    (!passport.name && own.name.trim()) ||
    (!passport.brand && own.brand) ||
    (!passport.model && own.vehicleModel)
  ) {
    return { ok: false, error: "kgTrkNoClear" };
  }
  if (
    passport.plate === normalizePlate(own.plate) &&
    passport.name === own.name.trim() &&
    passport.brand === (own.brand ?? "") &&
    passport.model === (own.vehicleModel ?? "")
  ) {
    return { ok: true, list, unchanged: true };
  }
  if (plateTakenBy(current, passport.plate, vehId)) return { ok: false, error: "kgTrkPlateTaken" };

  const vehicleId = await vehicleIdByPlate(ctx, passport.plate);
  const result = await logged(ctx, { externalId: vehId, plate: passport.plate, vehicleId }, async () => {
    const r = await ctx.call("PUT", `/v1/vehicles/${encodeURIComponent(vehId)}`, {
      plate: passport.plate,
      ...(passport.name ? { name: passport.name } : {}),
      ...(passport.brand ? { brand: passport.brand } : {}),
      ...(passport.model ? { model: passport.model } : {}),
    });
    if (r.status === 409) return { result: refusal(r), outcome: "refused", message: `edit: ${String(r.body?.reason ?? "")}` };
    if (r.status !== 200) throw new KepgeoApiError(r.status, "/v1/vehicles/{id}", r.body);
    return { result: null, outcome: "ok", message: `edit ${own.plate} → ${passport.plate}${passport.name ? ` · ${passport.name}` : ""}` };
  });
  if (result) return result;
  return { ok: true, list: await afterWrite(ctx) };
}

/**
 * Вернуть трекер хосту (`DELETE` = отвязать в склад, § 10: фирма не удаляет
 * трекер, а отдаёт). Поднятое реле — отказ Telematic (`relay-raised`): машина
 * осталась бы незаводящейся, а снять это было бы нечем. 404 — «уже нет».
 */
export async function releaseFirmTracker(id: string): Promise<TrackerWriteResult> {
  const ctx = await trackerContext("edit");
  const vehId = externalId(id);
  let own: FirmTracker | undefined;
  try {
    own = (await buildList(ctx)).trackers.find((v) => v.id === vehId);
  } catch (e) {
    throw toActionError(e);
  }
  if (!own) return { ok: false, error: "kgTrkGone" };
  const vehicleId = await vehicleIdByPlate(ctx, own.plate);
  const result = await logged(ctx, { externalId: vehId, plate: own.plate, vehicleId }, async () => {
    let r: KepgeoCallResult;
    try {
      r = await ctx.call("DELETE", `/v1/vehicles/${encodeURIComponent(vehId)}`);
    } catch (e) {
      // Уже нет у фирмы (хост забрал раньше) — исход тот же, что и нужен.
      if (e instanceof KepgeoApiError && e.status === 404) return { result: null, outcome: "ok", message: `release ${own!.imei}: already gone` };
      throw e;
    }
    if (r.status === 409) return { result: refusal(r), outcome: "refused", message: `release ${own!.imei}: ${String(r.body?.reason ?? "")}` };
    if (r.status !== 204 && r.status !== 200) throw new KepgeoApiError(r.status, "/v1/vehicles/{id}", r.body);
    return { result: null, outcome: "ok", message: `release ${own!.imei} (${own!.plate})` };
  });
  if (result) return result;
  return { ok: true, list: await afterWrite(ctx) };
}

/**
 * Сменить железо у той же машины: новый IMEI из склада, `veh_N` сохраняется —
 * единственный случай (§ 4), история и журнал остаются за машиной.
 */
export async function replaceFirmTracker(id: string, imeiRaw: string): Promise<TrackerWriteResult> {
  const ctx = await trackerContext("edit");
  const vehId = externalId(id);
  const imei = normalizeImei(imeiRaw);
  if (!imei) return { ok: false, error: "kgTrkBadImei" };
  let current: FirmTracker[];
  try {
    current = (await buildList(ctx)).trackers;
  } catch (e) {
    throw toActionError(e);
  }
  const own = current.find((v) => v.id === vehId);
  if (!own) return { ok: false, error: "kgTrkGone" };
  if (own.imei === imei) return { ok: false, error: "kgTrkSameTracker" };
  if (current.some((v) => v.imei === imei)) return { ok: false, error: "kgTrkImeiBusy" };

  const vehicleId = await vehicleIdByPlate(ctx, own.plate);
  const result = await logged(ctx, { externalId: vehId, plate: own.plate, vehicleId }, async () => {
    const r = await ctx.call("PUT", `/v1/vehicles/${encodeURIComponent(vehId)}/tracker`, { imei });
    if (r.status === 409) return { result: refusal(r), outcome: "refused", message: `replace ${own.imei} → ${imei}: ${String(r.body?.reason ?? "")}` };
    if (r.status !== 200) throw new KepgeoApiError(r.status, "/v1/vehicles/{id}/tracker", r.body);
    return { result: null, outcome: "ok", message: `replace ${own.imei} → ${imei} (${own.plate})` };
  });
  if (result) return result;
  return { ok: true, list: await afterWrite(ctx) };
}
