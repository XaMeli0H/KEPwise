// Последний регион карты KEPgeo — заглушка на время, пока своя позиция ещё не
// пришла (спек 2026-10-16, § 5.2). Ключ — по человеку и фирме: на общем
// планшете или после смены фирмы чужой регион не всплывает. Живёт 24 ч и
// стирается при выходе из аккаунта (`clearLastRegions` на странице входа).
// Это единственное, что остаётся от «где я» на устройстве; на сервер не уходит.
//
// localStorage в приватном режиме или с запретом сайта бросает — каждое
// обращение в try/catch, без него карта просто открывается на парке.
import type { Region } from "./camera";

const PREFIX = "kw-kepgeo-region:";
const TTL_MS = 24 * 60 * 60 * 1000;

const keyOf = (userId: string, orgId: string) => `${PREFIX}${userId}:${orgId}`;

function isRegion(v: unknown): v is Region {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (["lat", "lon", "latDelta", "lonDelta"] as const).every((k) => typeof r[k] === "number" && Number.isFinite(r[k]));
}

export function readLastRegion(userId: string, orgId: string): Region | null {
  try {
    const raw = localStorage.getItem(keyOf(userId, orgId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { at?: unknown; r?: unknown };
    if (typeof saved.at !== "number" || Date.now() - saved.at > TTL_MS || !isRegion(saved.r)) return null;
    const { lat, lon, latDelta, lonDelta } = saved.r;
    return { lat, lon, latDelta, lonDelta };
  } catch {
    return null;
  }
}

export function writeLastRegion(userId: string, orgId: string, r: Region): void {
  try {
    localStorage.setItem(keyOf(userId, orgId), JSON.stringify({ at: Date.now(), r }));
  } catch {
    // Хранилище закрыто — в следующий раз карта откроется на парке.
  }
}

/** Выход из аккаунта: регионы всех людей и фирм на этом устройстве. */
export function clearLastRegions(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Нечего стирать, если хранилище закрыто.
  }
}
