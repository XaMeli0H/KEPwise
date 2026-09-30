// src/lib/incidents/tracker-place.ts — место ДТП по трекеру машины (владелец 30.09):
// точка KEPgeo, ближайшая ко времени ДТП. Чистая логика без сети.
//
// Трекер честнее телефона: телефон говорит, где стоит человек сейчас, трекер —
// где была машина в момент ДТП, в том числе задним числом. Окно ±10 минут:
// в движении трекер пишет точку раз в минуту, на стоянке молчит — и стоящая
// после ДТП машина даёт последнюю точку до остановки, то есть место удара.
// Дальше десяти минут точка уже не про это ДТП — лучше честное «не нашлось».
import type { TrackPoint } from "@/lib/telematics/kepgeo-history";

export const TRACK_WINDOW_MS = 10 * 60_000;
/** Текущая точка машины годится, если снята не дальше этого от момента ДТП. */
export const LIVE_WINDOW_MS = 15 * 60_000;

export interface PlacePick {
  lat: number;
  lon: number;
  /** Время точки ISO. */
  at: string;
  /** Точка минус момент ДТП, минуты (со знаком: −4 — за 4 минуты до). */
  deltaMin: number;
}

/** Ближайшая ко времени ДТП точка трека в окне ±10 минут; точки без времени не годятся. */
export function nearestTrackPoint(points: readonly TrackPoint[], momentMs: number): PlacePick | null {
  let best: PlacePick | null = null;
  let bestAbs = Infinity;
  for (const p of points) {
    if (!p.fixTime) continue;
    const t = Date.parse(p.fixTime);
    if (!Number.isFinite(t)) continue;
    const d = t - momentMs;
    if (Math.abs(d) > TRACK_WINDOW_MS || Math.abs(d) >= bestAbs) continue;
    bestAbs = Math.abs(d);
    best = { lat: p.lat, lon: p.lon, at: new Date(t).toISOString(), deltaMin: Math.round(d / 60_000) };
  }
  return best;
}

/** Текущая точка машины, если она снята рядом с моментом ДТП (ДТП «только что»). */
export function livePoint(pos: { lat: number; lon: number; fixedAt: string | null }, momentMs: number): PlacePick | null {
  if (!pos.fixedAt) return null;
  const t = Date.parse(pos.fixedAt);
  if (!Number.isFinite(t) || Math.abs(t - momentMs) > LIVE_WINDOW_MS) return null;
  if (pos.lat === 0 && pos.lon === 0) return null;
  return { lat: pos.lat, lon: pos.lon, at: new Date(t).toISOString(), deltaMin: Math.round((t - momentMs) / 60_000) };
}

/** Окно запроса трека: ±10 минут вокруг момента, конец — не позже «сейчас». */
export function trackWindow(momentMs: number, nowMs: number): { since: string; until: string } | null {
  const since = momentMs - TRACK_WINDOW_MS;
  const until = Math.min(momentMs + TRACK_WINDOW_MS, nowMs);
  if (until <= since) return null;
  return { since: new Date(since).toISOString(), until: new Date(until).toISOString() };
}
