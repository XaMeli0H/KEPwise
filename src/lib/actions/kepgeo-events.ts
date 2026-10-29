"use server";

// Этап 4 KEPgeo (спек 2026-09-26, § 4 «events» и «Ночной график»): лента
// событий фирмы и ночной график машин.
//
// График задаётся только во вкладке «Блокировки» — сразу нескольким машинам
// (`listSchedules` / `saveSchedules`). Действий по одной машине из листа
// (`getSchedule` / `saveSchedule` / `clearSchedule`) нет с 12.10: пункт «Ночной
// график» из листа машины убран решением владельца.
//
// Гард — `firmContext` из kepgeo-guard: право «KEPgeo» (просмотр — лента и
// чтение графиков; «изменять» + биллинг — задать график; «изменять» без
// биллинга — убрать его, уровень `undo`), флаг платформы,
// подключение компании. Машины для графика — строки `vehicle_positions`
// АКТИВНОЙ организации по `external_id` (как у команд листа: депо правит
// только то, что видит). Пояс графика ставит сервер из настроек фирмы, не
// клиент. Запись — окно `commands` провайдера, пишется в журнал команд
// как `schedule` (кто, какую машину, что задал).

import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { firmContext, kepgeoOrgIds, scopePositions, toActionError, type FirmContext, type GuardLevel, type PositionRow } from "@/lib/telematics/kepgeo-guard";
import {
  EVENTS_LIMIT,
  isEventsRange,
  needsZoneNames,
  normalizeBounds,
  rangeBounds,
  parseEvents,
  parseZoneNames,
  validateSchedule,
  type KepgeoEvent,
  type NightSchedule,
  type ScheduleInput,
} from "@/lib/telematics/kepgeo-events";
import { finishCommandLog } from "@/lib/telematics/kepgeo-log";
import { parseBulkResults, parseSchedulesList, scheduleNote, type BulkResult } from "@/lib/telematics/kepgeo-locks";
import { trimMessage } from "@/lib/telematics/sync-server";

/** Чтение ленты и графика — короткий таймаут: это не команда. */
const READ_TIMEOUT_MS = 20_000;

export interface EventsResult {
  events: KepgeoEvent[];
  /** Номера машин по `veh_N` — для подписи строк без второго запроса. */
  plates: Record<string, string>;
  /** Имена зон по id — подпись въездов и выездов («въехала в зону · Депо»). */
  zones: Record<string, string>;
  since: string;
  until: string;
  /** Период был длиннее 31 суток и зажат — экран говорит об этом. */
  clipped: boolean;
  /** Зажим провайдера по назначению трекера: `{veh_N: iso}`. */
  clamped: Record<string, string> | null;
  /** Строк ровно лимит провайдера: есть ещё, сузь период или выбери машину. */
  truncated: boolean;
}

/**
 * Машины в поле зрения — фильтр ленты и подписи строк. Правило одно с отчётами
 * и зонами (`scopePositions`): компания видит точки всех своих организаций,
 * депо — только свои.
 */
async function scopePlates(ctx: FirmContext): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const r of await scopePositions(ctx.session.organization!.id, ctx.connOrgId)) out[r.external_id] = r.plate || r.external_id;
  return out;
}

/**
 * Лента событий: по умолчанию сутки, не дольше 31 суток, до 200 строк (новые
 * первыми — предел провайдера). Период чипом (`range`) считает сервер в поясе
 * фирмы — те же границы, что у истории; произвольный `since/until` —
 * нормализуется. Депо видит только события своих машин: ответ комнаты общий на
 * компанию, фильтруем по полю зрения.
 */
export async function listEvents(input: { range?: string; since?: string; until?: string; vehicle?: string } = {}): Promise<EventsResult> {
  const ctx = await firmContext("view", READ_TIMEOUT_MS);
  const now = new Date();
  const { since, until, clipped } = isEventsRange(input.range)
    ? { ...rangeBounds(input.range, now, ctx.session.organization?.timezone ?? null), clipped: false }
    : normalizeBounds(input.since, input.until, now);
  const plates = await scopePlates(ctx);
  const vehicle = typeof input.vehicle === "string" && input.vehicle ? input.vehicle : null;
  // Машина из запроса — только та, что есть у активной организации.
  if (vehicle && !(vehicle in plates)) throw new ActionError("notFound");

  const qs = new URLSearchParams({ since, until });
  if (vehicle) qs.set("vehicle", vehicle);
  let body: unknown;
  try {
    body = (await ctx.call("GET", `/v1/events?${qs.toString()}`)).body;
  } catch (e) {
    throw toActionError(e);
  }
  const parsed = parseEvents(body);
  const events = parsed.events.filter((e) => e.vehicleId in plates);
  // Имя зоны в событии Traccar не приходит — только её id. Список зон
  // спрашиваем, лишь когда в ленте есть въезд/выезд; не ответил — строки
  // остаются без имени, лента не падает.
  let zones: Record<string, string> = {};
  if (needsZoneNames(events)) {
    try {
      zones = parseZoneNames((await ctx.call("GET", "/v1/zones")).body);
    } catch {
      zones = {};
    }
  }
  return {
    events,
    plates,
    zones,
    since,
    until,
    clipped,
    clamped: parsed.clamped,
    truncated: parsed.events.length >= EVENTS_LIMIT,
  };
}

// ═══ Ночной график: «Блокировки», один график многим машинам (владелец 30.09) ═══

export interface SchedulesResult {
  /** `veh_N` → график; только машины активной организации (как карта и лист, прогулка п. 6). */
  schedules: Record<string, NightSchedule | null>;
  running: boolean;
}

/**
 * Машины активной организации — `external_id` → строка (для журнала и фильтра).
 * В «Hauptstandort» — всех депо с правом «KEPgeo» (для записи — «изменять» в депо машины).
 */
async function orgRows(ctx: FirmContext, level: GuardLevel): Promise<Map<string, PositionRow>> {
  const { data } = await createAdminClient()
    .from("vehicle_positions")
    .select("organization_id, external_id, plate, vehicle_id, lat, lon")
    .in("organization_id", kepgeoOrgIds(ctx.session, level));
  return new Map(((data ?? []) as PositionRow[]).map((r) => [r.external_id, r]));
}

/**
 * Графики всего парка одним запросом (`GET /v1/schedules`, окно `read`): по
 * машине за раз 45 строк съели бы окно фирмы 60/мин (прогулка 30.09, п. 4).
 */
export async function listSchedules(): Promise<SchedulesResult> {
  const ctx = await firmContext("view", READ_TIMEOUT_MS);
  const [rows, body] = await Promise.all([
    orgRows(ctx, "view"),
    ctx.call("GET", "/v1/schedules").then(
      (r) => r.body,
      (e: unknown) => {
        throw toActionError(e);
      },
    ),
  ]);
  const parsed = parseSchedulesList(body);
  const schedules: Record<string, NightSchedule | null> = {};
  for (const id of rows.keys()) schedules[id] = parsed.schedules[id] ?? null;
  return { schedules, running: parsed.running };
}

export interface BulkScheduleResult {
  results: BulkResult[];
  running: boolean;
}

/**
 * Задать (`input`) или снять (`null`) график у выбранных машин одной командой
 * провайдера. Задать — право «изменять» и пишущая подписка; снять — `undo`, как
 * у одиночного «Убрать график». Каждая машина — своя строка журнала команд:
 * кто и кому поменял график и какой был до того («was …»), видно в «Действиях» машины. Машина не из активной
 * организации — «не найдена», а не запись в чужую.
 */
export async function saveSchedules(externalIds: string[], input: ScheduleInput | null): Promise<BulkScheduleResult> {
  if (!Array.isArray(externalIds) || externalIds.length === 0 || externalIds.length > 500) throw new ActionError("notFound");
  const checked = input === null ? null : validateSchedule(input);
  if (checked && !checked.ok) throw new ActionError("kgPlanInvalid");
  // perVehicle: каждая машина ниже сверяется с правом в её депо (orgRows по уровню).
  const ctx = await firmContext(input === null ? "undo" : "edit", undefined, { perVehicle: true });
  const schedule: NightSchedule | null =
    checked && checked.ok ? { enabled: true, tz: ctx.session.organization?.timezone || "Europe/Berlin", ...checked.value } : null;

  const rows = await orgRows(ctx, input === null ? "undo" : "edit");
  const asked = [...new Set(externalIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64))];
  const own = asked.filter((id) => rows.has(id));
  const foreign: BulkResult[] = asked.filter((id) => !rows.has(id)).map((id) => ({ vehicleId: id, ok: false, reason: "not-found" }));
  if (own.length === 0) return { results: foreign, running: true };

  // Прежний график каждой машины — в её строку журнала (QA 30.09): массовое
  // «Задать/Убрать» иначе стирало, что было до него, без следа. Читаем с
  // сервера одним запросом (окно `read`), клиенту не верим. Не прочиталось —
  // «was unknown», но команду не срываем: журнал честно скажет, что не знаем.
  let before: Record<string, NightSchedule | null> | null = null;
  try {
    before = parseSchedulesList((await ctx.call("GET", "/v1/schedules")).body).schedules;
  } catch {
    before = null;
  }
  const was = (id: string) => `was ${scheduleNote(before ? (before[id] ?? null) : undefined)}`;

  // Журнал до команды: действие без следа хуже несделанного (как `logged`).
  const admin = createAdminClient();
  const actorName = ctx.session.profile?.full_name || ctx.session.email;
  const { data: entries, error } = await admin
    .from("kepgeo_command_log")
    .insert(
      own.map((id) => {
        const r = rows.get(id)!;
        return {
          organization_id: r.organization_id,
          vehicle_id: r.vehicle_id,
          external_id: r.external_id,
          plate: r.plate,
          command: "schedule" as const,
          actor_user_id: ctx.session.userId,
          actor_name: actorName,
        };
      }),
    )
    .select("id, external_id");
  if (error || !entries || entries.length !== own.length) throw new ActionError("kgErrLog");
  const logId = new Map((entries as { id: string; external_id: string }[]).map((e) => [e.external_id, e.id]));
  const what = schedule ? `set ${schedule.workFrom}-${schedule.workUntil} d=${schedule.workDays.join("")} tz=${schedule.tz} (bulk ${own.length})` : `cleared (bulk ${own.length})`;

  let status: number;
  let body: unknown;
  try {
    ({ status, body } = await ctx.call("PUT", "/v1/schedules", { vehicleIds: own, schedule }));
  } catch (e) {
    await Promise.all(own.map((id) => finishCommandLog(admin, logId.get(id)!, "error", `${was(id)}: ${trimMessage(e)}`)));
    throw toActionError(e);
  }
  if (status === 409) {
    await Promise.all(own.map((id) => finishCommandLog(admin, logId.get(id)!, "refused", `${what}; ${was(id)}: ${String((body as { reason?: string })?.reason ?? "409")}`)));
    throw new ActionError("kgPlanInvalid");
  }
  const results = parseBulkResults(body, own);
  await Promise.all(
    results.map((r) => finishCommandLog(admin, logId.get(r.vehicleId)!, r.ok ? "ok" : "refused", r.ok ? `${what}; ${was(r.vehicleId)}` : `${what}; ${was(r.vehicleId)}: ${r.reason}`)),
  );
  return { results: [...results, ...foreign], running: (body as { running?: unknown })?.running !== false };
}
