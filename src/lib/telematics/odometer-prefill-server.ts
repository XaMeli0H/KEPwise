import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { prefillDecision, type OdometerPrefill, type TrackerOdometer } from "./odometer-prefill";
import { signSnapshot } from "./odometer-snapshot";

const JOURNAL_DAYS = 60;

type PositionRow = {
  vehicle_id: string | null;
  odometer_km: number | null;
  fixed_at: string | null;
  last_update_at: string | null;
  fetched_at: string | null;
};
type EntryRow = { vehicle_id: string; odometer: number; recorded_at: string };

function newer(map: Map<string, TrackerOdometer>, id: string, r: TrackerOdometer) {
  const cur = map.get(id);
  if (!cur || Date.parse(r.at) > Date.parse(cur.at)) map.set(id, r);
}

/**
 * Последнее показание одометра с трекера по каждой машине. Служебный ключ:
 * вызывающий уже прошёл гард и отдаёт сюда только id машин своей организации.
 * Сбой чтения — пустая Map: форма должна открыться и без трекера.
 */
export async function loadTrackerOdometers(vehicleIds: string[]): Promise<Map<string, TrackerOdometer>> {
  const out = new Map<string, TrackerOdometer>();
  if (!vehicleIds.length) return out;
  try {
    const db = createAdminClient();
    const since = new Date(Date.now() - JOURNAL_DAYS * 86_400_000).toISOString();
    const [positions, entries] = await Promise.all([
      db
        .from("vehicle_positions")
        .select("vehicle_id, odometer_km, fixed_at, last_update_at, fetched_at")
        .in("vehicle_id", vehicleIds)
        .not("odometer_km", "is", null)
        .not("vehicle_id", "is", null),
      readAll<EntryRow>((from, to) =>
        db
          .from("vehicle_odometer_entries")
          .select("vehicle_id, odometer, recorded_at")
          .in("vehicle_id", vehicleIds)
          .eq("source", "telematics")
          .is("voided_at", null)
          .gte("recorded_at", since)
          .order("recorded_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
    ]);
    if (positions.error) throw new Error(positions.error.message);
    if (entries.error) throw new Error(entries.error.message);
    for (const r of (positions.data ?? []) as PositionRow[]) {
      const at = r.fixed_at ?? r.last_update_at ?? r.fetched_at;
      if (!r.vehicle_id || r.odometer_km == null || !at) continue;
      newer(out, r.vehicle_id, { km: r.odometer_km, at });
    }
    for (const r of entries.data) newer(out, r.vehicle_id, { km: r.odometer, at: r.recorded_at });
    return out;
  } catch (e) {
    console.error("loadTrackerOdometers failed", e);
    return new Map();
  }
}

/**
 * Показания для форм: подписываем снимок для КАЖДОЙ машины с показанием (и для
 * `jump`, и для `skip`), чтобы след источника сохранился даже без подстановки.
 */
export async function loadOdometerPrefills(
  vehicles: { id: string; currentOdometer: number }[],
  now: number = Date.now(),
): Promise<Record<string, OdometerPrefill>> {
  const readings = await loadTrackerOdometers(vehicles.map((v) => v.id));
  const out: Record<string, OdometerPrefill> = {};
  for (const v of vehicles) {
    const r = readings.get(v.id);
    if (!r) continue;
    out[v.id] = {
      km: r.km,
      at: r.at,
      token: signSnapshot(v.id, r, now),
      decision: prefillDecision(r, v.currentOdometer),
    };
  }
  return out;
}
