"use server";

// Этап 4 KEPgeo (спек 2026-09-26, § 4 «events» и «Ночной график»): лента
// событий фирмы и ночной график по машине.
//
// Гард — `firmContext` из kepgeo-guard: право «KEPgeo» (просмотр — лента и
// чтение графика; «изменять» + биллинг — задать график; «изменять» без
// биллинга — убрать его, уровень `undo`), флаг платформы,
// подключение компании. Машина для графика — строка `vehicle_positions`
// АКТИВНОЙ организации по `external_id` (как у команд листа: депо правит
// только то, что видит). Пояс графика ставит сервер из настроек фирмы, не
// клиент. PUT/DELETE — окно `commands` провайдера, пишутся в журнал команд
// как `schedule` (кто, какую машину, что задал).

import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { createKepgeoCommands } from "@/lib/telematics/kepgeo";
import { firmContext, logged, scopePositions, toActionError, type FirmContext, type PositionRow, type VehicleContext } from "@/lib/telematics/kepgeo-guard";
import {
  EVENTS_LIMIT,
  isEventsRange,
  needsZoneNames,
  normalizeBounds,
  rangeBounds,
  parseEvents,
  parseZoneNames,
  parseScheduleResponse,
  validateSchedule,
  type KepgeoEvent,
  type NightSchedule,
  type ScheduleInput,
} from "@/lib/telematics/kepgeo-events";
import { finishCommandLog } from "@/lib/telematics/kepgeo-log";
import { parseBulkResults, parseSchedulesList, scheduleNote, type BulkResult } from "@/lib/telematics/kepgeo-locks";
import { parseCreds, trimMessage } from "@/lib/telematics/sync-server";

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

// ═══ Ночной график ════════════════════════════════════════════════════════

export interface ScheduleResult {
  schedule: NightSchedule | null;
  /** Здоровье планировщика Telematic: `false` — график сейчас не исполняется. */
  running: boolean;
}

/** Строка машины активной организации — гард на `external_id` как у команд листа. */
async function positionRow(ctx: FirmContext, externalId: string): Promise<PositionRow> {
  if (typeof externalId !== "string" || !externalId || externalId.length > 64) throw new ActionError("notFound");
  const { data: row } = await createAdminClient()
    .from("vehicle_positions")
    .select("organization_id, external_id, plate, vehicle_id, lat, lon")
    .eq("organization_id", ctx.session.organization!.id)
    .eq("external_id", externalId)
    .maybeSingle();
  if (!row) throw new ActionError("notFound");
  return row as PositionRow;
}

/** Контекст для журнала команд: строка машины плюс команды драйвера (журналу нужны только строка и сессия). */
async function scheduleContext(externalId: string, level: "view" | "edit" | "undo"): Promise<{ firm: FirmContext; vehicle: VehicleContext }> {
  const firm = await firmContext(level);
  const row = await positionRow(firm, externalId);
  const commands = createKepgeoCommands(firm.config, await parseCreds(firm.connOrgId), {
    userId: firm.session.userId,
    email: firm.session.email,
  });
  return { firm, vehicle: { session: firm.session, row, commands } };
}

/** Текущий график машины (окно `read`): просмотр — как лист. */
export async function getSchedule(externalId: string): Promise<ScheduleResult> {
  const firm = await firmContext("view", READ_TIMEOUT_MS);
  const row = await positionRow(firm, externalId);
  try {
    const { body } = await firm.call("GET", `/v1/vehicles/${encodeURIComponent(row.external_id)}/schedule`);
    return parseScheduleResponse(body);
  } catch (e) {
    throw toActionError(e);
  }
}

/**
 * Задать график: право «изменять» + биллинг. Пояс — организации; `enabled`
 * всегда true (выключенный график хранить незачем — есть «Убрать»). Отказ
 * провайдера `409 bad-schedule` — словами, не исключением журнала.
 */
export async function saveSchedule(externalId: string, input: ScheduleInput): Promise<ScheduleResult> {
  const checked = validateSchedule(input);
  if (!checked.ok) throw new ActionError("kgPlanInvalid");
  const { firm, vehicle } = await scheduleContext(externalId, "edit");
  const schedule: NightSchedule = {
    enabled: true,
    tz: firm.session.organization?.timezone || "Europe/Berlin",
    ...checked.value,
  };
  // Отказ провайдера по правилу (409) — исход журнала `refused`, как у трекеров
  // и блокировки: это не сбой, а «не принято»; `error` — только исключения.
  const saved = await logged(vehicle, "schedule", async () => {
    const { status, body } = await firm.call("PUT", `/v1/vehicles/${encodeURIComponent(vehicle.row.external_id)}/schedule`, schedule);
    if (status === 409) {
      return { result: null, outcome: "refused", message: `set refused: ${String(body?.reason ?? body?.detail ?? "409")}` };
    }
    return {
      result: parseScheduleResponse(body),
      outcome: "ok",
      message: `set ${schedule.workFrom}-${schedule.workUntil} d=${schedule.workDays.join("")} tz=${schedule.tz}`,
    };
  });
  if (!saved) throw new ActionError("kgPlanInvalid");
  return saved;
}

/**
 * Убрать график: ночью машина остаётся свободной. Право «изменять» без
 * биллинга (уровень `undo`, решение владельца после /qa 26.09): снятие только
 * убирает ограничение — фирма в read_only не должна жить с графиком, который
 * запирает машины, до оплаты. Задать/изменить график — `edit` (с биллингом).
 */
export async function clearSchedule(externalId: string): Promise<void> {
  const { firm, vehicle } = await scheduleContext(externalId, "undo");
  const cleared = await logged(vehicle, "schedule", async () => {
    const { status, body } = await firm.call("DELETE", `/v1/vehicles/${encodeURIComponent(vehicle.row.external_id)}/schedule`);
    if (status === 409) return { result: false, outcome: "refused", message: `clear refused: ${String(body?.reason ?? body?.detail ?? "409")}` };
    return { result: true, outcome: "ok", message: "cleared" };
  });
  if (!cleared) throw new ActionError("kgErrProvider");
}

// ── «Блокировки»: один график многим машинам (владелец 30.09) ─────────────────

export interface SchedulesResult {
  /** `veh_N` → график; только машины активной организации (как карта и лист, прогулка п. 6). */
  schedules: Record<string, NightSchedule | null>;
  running: boolean;
}

/** Машины активной организации — `external_id` → строка (для журнала и фильтра). */
async function orgRows(ctx: FirmContext): Promise<Map<string, PositionRow>> {
  const { data } = await createAdminClient()
    .from("vehicle_positions")
    .select("organization_id, external_id, plate, vehicle_id, lat, lon")
    .eq("organization_id", ctx.session.organization!.id);
  return new Map(((data ?? []) as PositionRow[]).map((r) => [r.external_id, r]));
}

/**
 * Графики всего парка одним запросом (`GET /v1/schedules`, окно `read`): по
 * машине за раз 45 строк съели бы окно фирмы 60/мин (прогулка 30.09, п. 4).
 */
export async function listSchedules(): Promise<SchedulesResult> {
  const ctx = await firmContext("view", READ_TIMEOUT_MS);
  const [rows, body] = await Promise.all([
    orgRows(ctx),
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
  const ctx = await firmContext(input === null ? "undo" : "edit");
  const schedule: NightSchedule | null =
    checked && checked.ok ? { enabled: true, tz: ctx.session.organization?.timezone || "Europe/Berlin", ...checked.value } : null;

  const rows = await orgRows(ctx);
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
