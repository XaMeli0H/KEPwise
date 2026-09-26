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
