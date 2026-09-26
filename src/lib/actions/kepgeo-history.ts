"use server";

// История машины KEPgeo (спек 2026-09-26 § 4 «История», этап 3): трек,
// поездки, стоянки, сводка за 24 ч / 7 дней / 30 дней — живой запрос к `/v1`
// при открытии, в базе ничего не храним (решение 2.9).
//
// Гард — уровень «просмотр» через `vehicleContext`: право «KEPgeo», флаг
// платформы, машина — строка `vehicle_positions` АКТИВНОЙ организации по
// `external_id` (депо не смотрит историю соседнего депо, даже зная veh_N).
// Наблюдатель платформы без сессии поддержки не проходит: история тратит окно
// `read` фирмы. Это чтение — в журнал команд не пишем.
//
// Таймаут 30 с: трек за неделю — тысячи точек, у Traccar это не мгновенно;
// у сегмента `/kepgeo` стоит `maxDuration = 60`, запас есть.

import { ActionError } from "@/lib/actions/action-error";
import { KepgeoApiError, type KepgeoCall } from "@/lib/telematics/kepgeo";
import { firmContext, toActionError, vehicleContext } from "@/lib/telematics/kepgeo-guard";
import {
  isHistoryRange,
  parseStops,
  parseSummary,
  parseTrack,
  parseTrips,
  rangeBounds,
  trackAllowed,
  type HistoryRange,
  type StopsResult,
  type SummaryResult,
  type TrackResult,
  type TripsResult,
} from "@/lib/telematics/kepgeo-history";

const HISTORY_TIMEOUT_MS = 30_000;

interface HistoryContext {
  externalId: string;
  call: KepgeoCall;
  since: string;
  until: string;
}

/**
 * Оба гарда разом: `vehicleContext` даёт машину активной организации,
 * `firmContext` — вызов `/v1` с таймаутом чтения. Сессия кэширована на
 * запрос (React cache), поэтому второй гард стоит одного чтения подключения.
 */
async function historyContext(externalId: string, range: unknown): Promise<HistoryContext> {
  if (!isHistoryRange(range)) throw new ActionError("errValueUnsupported");
  const [vehicle, firm] = await Promise.all([vehicleContext(externalId, "view"), firmContext("view", HISTORY_TIMEOUT_MS)]);
  const { since, until } = rangeBounds(range, new Date(), vehicle.session.organization?.timezone ?? null);
  return { externalId: vehicle.row.external_id, call: firm.call, since, until };
}

function historyPath(ctx: HistoryContext, kind: "track" | "trips" | "stops"): string {
  return `/v1/vehicles/${encodeURIComponent(ctx.externalId)}/${kind}?since=${encodeURIComponent(ctx.since)}&until=${encodeURIComponent(ctx.until)}`;
}

/** Отказ провайдера → код для человека; слишком длинный период — своим словом. */
function historyError(e: unknown): ActionError {
  if (e instanceof KepgeoApiError && e.status === 400 && e.reason === "bad-range") return new ActionError("kgErrHistTooLong");
  return toActionError(e);
}

/** Точки трека за период (≤ 7 дней у провайдера; 30 дней — отказ словами). */
export async function vehicleTrack(externalId: string, range: HistoryRange): Promise<TrackResult> {
  if (!isHistoryRange(range) || !trackAllowed(range)) throw new ActionError("kgErrHistTooLong");
  const ctx = await historyContext(externalId, range);
  try {
    const r = await ctx.call("GET", historyPath(ctx, "track"));
    return parseTrack(r.body);
  } catch (e) {
    throw historyError(e);
  }
}

/** Поездки за период — как Traccar trips, поля в camelCase, км/ч и литры. */
export async function vehicleTrips(externalId: string, range: HistoryRange): Promise<TripsResult> {
  const ctx = await historyContext(externalId, range);
  try {
    const r = await ctx.call("GET", historyPath(ctx, "trips"));
    return parseTrips(r.body);
  } catch (e) {
    throw historyError(e);
  }
}

/** Стоянки за период. */
export async function vehicleStops(externalId: string, range: HistoryRange): Promise<StopsResult> {
  const ctx = await historyContext(externalId, range);
  try {
    const r = await ctx.call("GET", historyPath(ctx, "stops"));
    return parseStops(r.body);
  } catch (e) {
    throw historyError(e);
  }
}

/** Сводка по машине за период: путь, скорости, моточасы, топливо. */
export async function vehicleSummary(externalId: string, range: HistoryRange): Promise<SummaryResult> {
  const ctx = await historyContext(externalId, range);
  try {
    const r = await ctx.call(
      "GET",
      `/v1/summary?since=${encodeURIComponent(ctx.since)}&until=${encodeURIComponent(ctx.until)}&vehicle=${encodeURIComponent(ctx.externalId)}`,
    );
    return parseSummary(r.body, ctx.externalId);
  } catch (e) {
    throw historyError(e);
  }
}
