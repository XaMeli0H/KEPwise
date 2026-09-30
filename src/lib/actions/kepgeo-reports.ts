"use server";

// Отчёты KEPgeo: с 30.09 — «по дням» (владелец, вариант C): литры и км каждой
// машины по дням из `GET /v1/summary/daily`. Данные читаются у провайдера на
// каждый запрос, в базе их нет (§ 2.9). Прежняя сводка по периоду (`fleetSummary`)
// удалена вместе с её экраном.
//
// Гард — `firmContext("view")`: это чтение, право «KEPgeo» (просмотр); окно
// `read` провайдера — общее у фирмы, наблюдатель платформы без сессии
// поддержки его не тратит (гард откажет).

import { ActionError } from "@/lib/actions/action-error";
import { KepgeoApiError } from "@/lib/telematics/kepgeo";
import { firmContext, isDepotScope, scopePositions, toActionError } from "@/lib/telematics/kepgeo-guard";
import { DAILY_MAX_DAYS, parseDaily, periodDays, type DailyRow } from "@/lib/telematics/kepgeo-daily";
import { createAdminClient } from "@/lib/supabase/admin";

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
  // Водители — сервисным ключом после гарда `firmContext` и только по машинам
  // поля зрения: `kepgeo_fleet` под правами человека отвечает лишь по организации,
  // где он состоит напрямую, и у компании машины депо были «без водителя»
  // (стыки 30.09). Имя — как у карты: закреплённый сотрудник, у архивной нет.
  const admin = createAdminClient();
  const vehicleIds = [...new Set(vehicleOf.values())];
  const { data: vehicles } = vehicleIds.length
    ? await admin.from("vehicles").select("id, assigned_employee_id, is_archived").in("id", vehicleIds).limit(vehicleIds.length)
    : { data: [] };
  const employeeIds = [...new Set(((vehicles ?? []) as { assigned_employee_id: string | null }[]).map((v) => v.assigned_employee_id).filter((x): x is string => Boolean(x)))];
  const { data: people } = employeeIds.length
    ? await admin.from("employees").select("id, full_name").in("id", employeeIds).limit(employeeIds.length)
    : { data: [] };
  const nameOf = new Map(((people ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? ""]));
  const driverByVehicle = new Map<string, string>();
  for (const v of (vehicles ?? []) as { id: string; assigned_employee_id: string | null; is_archived: boolean }[]) {
    const name = !v.is_archived && v.assigned_employee_id ? nameOf.get(v.assigned_employee_id) : "";
    if (name) driverByVehicle.set(v.id, name);
  }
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
