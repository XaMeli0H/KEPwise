"use server";

// Место ДТП по трекеру KEPgeo (владелец 30.09): точка машины, ближайшая ко
// времени ДТП, и улица по ней. Кнопка стоит в «Месте ДТП» рядом с «Взять место
// с телефона». Права — два: заводить ДТП («ДТП и штрафы: изменять») и видеть
// KEPgeo (`firmContext("view")`: модуль, флаг платформы, не наблюдатель без
// режима поддержки) — трек машины без права на KEPgeo не отдаём и через ДТП.
import { ActionError } from "@/lib/actions/action-error";
import { requireIncidentsEdit } from "@/lib/incidents/lookup-server";
import { momentToUtcIso } from "@/lib/incidents/form-input";
import { livePoint, nearestTrackPoint, trackerMayHaveMoved, trackWindow, type PlacePick } from "@/lib/incidents/tracker-place";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseTrack } from "@/lib/telematics/kepgeo-history";
import { firmContext, toActionError } from "@/lib/telematics/kepgeo-guard";

export interface TrackerPlace extends PlacePick {
  /** Улица по координатам (Google через Telematic); `null` — геокодер не ответил. */
  address: string | null;
  plate: string;
  /**
   * ДТП старше суток: точка взята с трекера, который стоит на машине СЕЙЧАС, а
   * истории перестановок трекеров нет — экран просит сверить место по карте.
   */
  trackerMayHaveMoved: boolean;
}

const TIMEOUT_MS = 20_000;

/**
 * `vehicleId` — машина парка; момент — либо как в поле формы (`moment`,
 * «YYYY-MM-DDTHH:mm» в поясе фирмы), либо уже UTC (`momentIso`, шаг карточки).
 */
export async function accidentPlaceFromTracker(input: { vehicleId: string; moment?: string; momentIso?: string }): Promise<TrackerPlace> {
  const session = await requireIncidentsEdit();
  const ctx = await firmContext("view", TIMEOUT_MS);
  const orgId = session.organization.id;
  const vehicleId = typeof input?.vehicleId === "string" ? input.vehicleId : "";
  if (!vehicleId || vehicleId.length > 64) throw new ActionError("accTrackerNone");
  const momentIso =
    typeof input.momentIso === "string" && Number.isFinite(Date.parse(input.momentIso))
      ? new Date(input.momentIso).toISOString()
      : momentToUtcIso(String(input.moment ?? ""), session.organization.timezone || "Europe/Berlin");
  const momentMs = Date.parse(momentIso);

  const { data: row } = await createAdminClient()
    .from("vehicle_positions")
    .select("external_id, plate, lat, lon, fixed_at")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .maybeSingle();
  if (!row) throw new ActionError("accTrackerNone");

  let pick: PlacePick | null = null;
  const window = trackWindow(momentMs, Date.now());
  if (window) {
    try {
      const qs = new URLSearchParams(window);
      const { body } = await ctx.call("GET", `/v1/vehicles/${encodeURIComponent(row.external_id as string)}/track?${qs.toString()}`);
      pick = nearestTrackPoint(parseTrack(body).points, momentMs);
    } catch (e) {
      throw toActionError(e);
    }
  }
  // ДТП «только что»: трек мог ещё не дойти — последняя точка машины рядом с моментом.
  pick ??= livePoint({ lat: row.lat as number, lon: row.lon as number, fixedAt: (row.fixed_at as string | null) ?? null }, momentMs);
  if (!pick) throw new ActionError("accTrackerNoPoint");

  let address: string | null = null;
  try {
    const { body } = await ctx.call("POST", "/v1/addresses", { points: [{ lat: pick.lat, lon: pick.lon }] });
    const a = (body as { addresses?: unknown[] } | null)?.addresses?.[0];
    address = typeof a === "string" && a.trim() ? a.trim() : null;
  } catch {
    // Улица — удобство: без геокодера координаты и карта всё равно верны, улицу впишут руками.
    address = null;
  }
  return { ...pick, address, plate: (row.plate as string) || "", trackerMayHaveMoved: trackerMayHaveMoved(momentMs, Date.now()) };
}
