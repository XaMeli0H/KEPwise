"use server";

// Отчёты KEPgeo (спек 2026-09-26, § 4 `GET /v1/summary`, этап 5): сводка по
// парку за период — километры, скорости, моточасы, топливо по каждой машине.
// Данные читаются у провайдера на каждый запрос, в базе их нет (§ 2.9);
// таймаут 30 с — год по 50 машинам Traccar считает не мгновенно.
//
// Гард — `firmContext("view")`: это чтение, право «KEPgeo» (просмотр); окно
// `read` провайдера — общее у фирмы, наблюдатель платформы без сессии
// поддержки его не тратит (гард откажет). Период — датами формы в поясе
// фирмы: границы считает `summaryRange`, не клиент.

import { ActionError } from "@/lib/actions/action-error";
import { KepgeoApiError } from "@/lib/telematics/kepgeo";
import { firmContext, isDepotScope, scopePositions, toActionError } from "@/lib/telematics/kepgeo-guard";
import { parseSummary, summaryRange, type SummaryRow } from "@/lib/telematics/kepgeo-zones";
import { DAILY_MAX_DAYS, parseDaily, periodDays, type DailyRow } from "@/lib/telematics/kepgeo-daily";
import { createClient } from "@/lib/supabase/server";

const SUMMARY_TIMEOUT_MS = 30_000;

export interface FleetSummaryResult {
  rows: SummaryRow[];
  /** veh_N → ISO: начало периода сдвинуто к назначению трекера. */
  clamped: Record<string, string>;
  /** veh_N → госномер по точкам поля зрения (компания — все её организации, депо — свои). */
  plates: Record<string, string>;
  /**
   * veh_N, сшитые с машиной парка. Остальные подписаны «нет в автопарке»: номер
   * трекера не совпал ни с одной машиной этой организации (или точки нет
   * вовсе) — это не «без госномера».
   */
  inFleet: string[];
  since: string;
  until: string;
}

/** Отказ провайдера → код; период длиннее его предела — словами отчёта, а не «ошибка провайдера». */
function summaryError(e: unknown): ActionError {
  if (e instanceof KepgeoApiError && e.status === 400 && e.reason === "bad-range") return new ActionError("kgRepRangeTooLong");
  return toActionError(e);
}

export async function fleetSummary(input: { since: string; until: string }): Promise<FleetSummaryResult> {
  const since = typeof input?.since === "string" ? input.since : "";
  const until = typeof input?.until === "string" ? input.until : "";
  const ctx = await firmContext("view", SUMMARY_TIMEOUT_MS);
  // Гард без организации не возвращается; типу это надо сказать.
  const org = ctx.session.organization;
  if (!org) throw new ActionError("Unauthorized");
  const range = summaryRange(since, until, org.timezone);
  if (!range.ok) throw new ActionError(range.code);

  const orgId = org.id;
  const [positions, response] = await Promise.all([
    // Госномера — из точек поля зрения: компания видит машины всех своих
    // организаций (у сводки весь парк комнаты), депо — только свои.
    scopePositions(orgId, ctx.connOrgId),
    ctx.call("GET", `/v1/summary?since=${encodeURIComponent(range.sinceIso)}&until=${encodeURIComponent(range.untilIso)}`).catch((e: unknown) => {
      throw summaryError(e);
    }),
  ]);
  const plates: Record<string, string> = {};
  const inFleet: string[] = [];
  for (const p of positions) {
    plates[p.external_id] = p.plate || p.external_id;
    if (p.vehicle_id) inFleet.push(p.external_id);
  }

  const summary = parseSummary(response.body);
  // Депо: подключение общее с компанией, сводка приходит по всему парку —
  // показываем только машины своей локации, как на карте.
  const rows = isDepotScope(orgId, ctx.connOrgId) ? summary.rows.filter((r) => r.vehicleId in plates) : summary.rows;
  const clamped: Record<string, string> = {};
  for (const r of rows) if (summary.clamped[r.vehicleId]) clamped[r.vehicleId] = summary.clamped[r.vehicleId];
  return { rows, clamped, plates, inFleet, since, until };
}

// ── Отчёт «по дням» (владелец 30.09, вариант C) ─────────────────────────────

/** Посуточная сводка — до 92 отчётов Traccar на запрос: таймаут длиннее. */
const DAILY_TIMEOUT_MS = 55_000;

export interface FleetDailyResult {
  rows: DailyRow[];
  clamped: Record<string, string>;
  /** veh_N → госномер по полю зрения (компания — все её организации, депо — свои). */
  plates: Record<string, string>;
  /** veh_N → закреплённый водитель (как в списке карты), для поиска и подписи. */
  drivers: Record<string, string>;
  /** veh_N, сшитые с машиной парка; остальные — «нет в автопарке». */
  inFleet: string[];
  since: string;
  until: string;
}

/**
 * Литры и км по машинам и дням за период (≤ 92 дня): `GET /v1/summary/daily`,
 * сутки режет провайдер по поясу фирмы. «Нет данных» по литрам решает
 * `parseDaily` — не ноль. Поле зрения то же, что у сводки: депо — свои машины.
 */
export async function fleetDaily(input: { since: string; until: string }): Promise<FleetDailyResult> {
  const since = typeof input?.since === "string" ? input.since : "";
  const until = typeof input?.until === "string" ? input.until : "";
  const days = periodDays(since, until);
  if (days === null) throw new ActionError("kgRepRangeBad");
  if (days > DAILY_MAX_DAYS) throw new ActionError("kgRepDailyTooLong");
  const ctx = await firmContext("view", DAILY_TIMEOUT_MS);
  const org = ctx.session.organization;
  if (!org) throw new ActionError("Unauthorized");
  const orgId = org.id;
  const tz = org.timezone || "Europe/Berlin";

  const qs = new URLSearchParams({ since, until, tz });
  const [positions, response] = await Promise.all([
    scopePositions(orgId, ctx.connOrgId),
    ctx.call("GET", `/v1/summary/daily?${qs.toString()}`).catch((e: unknown) => {
      if (e instanceof KepgeoApiError && e.status === 400 && e.reason === "bad-range") throw new ActionError("kgRepDailyTooLong");
      throw toActionError(e);
    }),
  ]);
  const plates: Record<string, string> = {};
  const inFleet: string[] = [];
  const vehicleOf = new Map<string, string>();
  for (const p of positions) {
    plates[p.external_id] = p.plate || p.external_id;
    if (p.vehicle_id) {
      inFleet.push(p.external_id);
      vehicleOf.set(p.external_id, p.vehicle_id);
    }
  }
  // Водители — той же функцией, что у карты, по каждой организации поля зрения.
  const supabase = await createClient();
  const orgIds = [...new Set(positions.map((p) => p.organization_id))];
  const fleets = await Promise.all(orgIds.map((id) => supabase.rpc("kepgeo_fleet", { p_org: id })));
  const driverByVehicle = new Map<string, string>();
  for (const f of fleets) for (const v of (f.data ?? []) as { id: string; driver_name: string | null }[]) if (v.driver_name) driverByVehicle.set(v.id, v.driver_name);
  const drivers: Record<string, string> = {};
  for (const [ext, vid] of vehicleOf) {
    const d = driverByVehicle.get(vid);
    if (d) drivers[ext] = d;
  }

  const parsed = parseDaily(response.body);
  const rows = isDepotScope(orgId, ctx.connOrgId) ? parsed.rows.filter((r) => r.vehicleId in plates) : parsed.rows;
  const clamped: Record<string, string> = {};
  for (const id of new Set(rows.map((r) => r.vehicleId))) if (parsed.clamped[id]) clamped[id] = parsed.clamped[id];
  return { rows, clamped, plates, drivers, inFleet, since, until };
}
