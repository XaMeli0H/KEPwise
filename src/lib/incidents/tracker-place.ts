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

/**
 * Трекер могли переставить (QA 30.09, F8c). Истории «какой трекер стоял на
 * машине в тот день» у нас нет — точку берём с трекера, который стоит на машине
 * СЕЙЧАС. Для ДТП «только что» это неважно, для ДТП позавчера — уже нет: если
 * трекер за это время переехал на другую машину, трек покажет чужое место.
 * Молча выдавать такую точку за факт нельзя, поэтому старше суток — пометка.
 */
export const TRACKER_MOVED_AFTER_MS = 24 * 60 * 60_000;

export function trackerMayHaveMoved(momentMs: number, nowMs: number): boolean {
  return nowMs - momentMs > TRACKER_MOVED_AFTER_MS;
}

/**
 * Улица после новой точки (QA 30.09, F3). `lastAuto` — улица, которую мы сами
 * подставили в прошлый раз. Поле, которое всё ещё равно ей (или пустое), —
 * наше, и его заменяем адресом новой точки; вписанное руками не трогаем никогда.
 * Новая точка без адреса стирает прежнюю автоулицу: она про другую точку.
 */
export function streetAfterPoint(current: string, lastAuto: string | null, address: string | null): string {
  const ours = !current.trim() || (lastAuto != null && current === lastAuto);
  if (!ours) return current;
  return address ?? "";
}

/** Улица после «Убрать координаты»: автоулица уходит вместе с точкой, ручная остаётся. */
export function streetAfterClear(current: string, lastAuto: string | null): string {
  return lastAuto != null && current === lastAuto ? "" : current;
}
