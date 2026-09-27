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
import { parseCreds } from "@/lib/telematics/sync-server";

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
