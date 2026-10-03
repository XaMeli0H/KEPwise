// src/lib/fleet-usage/load-server.ts — данные листа «Использование машин».
//
// Зовётся ТОЛЬКО после гарда (`canViewUsage` на экране, `beginReportExport` в
// выгрузке): читает сервисным ключом, потому что
//   • область — вся фирма из головной компании (`company_org_ids`, решение 1), а
//     человек может не состоять в депо;
//   • отметки читаются по машине, а не по организации строки: переехавшая машина
//     приносит свои дни (миграция 217);
//   • KEPgeo — от имени ФИРМЫ, не от права «KEPgeo» смотрящего: цифры одинаковы
//     для всех, кто открыл лист (решение 4).
// Каждая выборка ограничена организациями области, вычисленной из сессии.
import "server-only";
import type { SessionContext, VacationWeek } from "@/types/database";
import { canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { canExportReports } from "@/lib/auth/report-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { resolveFederalState } from "@/lib/scheduling/holidays";
import { vehicleStatusesOnDay, type StatusEvent } from "@/lib/fleet/status-at";
import { comparePlates } from "@/lib/fleet/sort";
import { loadTourDays } from "@/lib/tourenplanung/period";
import { addDays } from "@/lib/tourenplanung/week";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import type { AssignmentSpan } from "@/lib/fleet/driver-at";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { createKepgeoCall } from "@/lib/telematics/kepgeo";
import { parseCreds } from "@/lib/telematics/sync-server";
import { parseDaily } from "@/lib/telematics/kepgeo-daily";
import type { TelematicsConfig } from "@/lib/telematics/types";
import { monthBounds, monthCalendar, workdayCount, type MonthDay } from "./calendar";
import { vehiclePlanDays, type PlanVehicle } from "./plan";
import {
  buildUsageGrid,
  cellKey,
  inFleet,
  PLAN_SINCE,
  vehiclesInMonth,
  type UsageCode,
  type UsageGrid,
  type UsageMarkRow,
  type UsageVehicle,
} from "./grid";

type Admin = ReturnType<typeof createAdminClient>;
type TourDb = Parameters<typeof loadTourDays>[0];

/** Смотреть лист: автопарк, планирование туров или «Отчёты». */
export function canViewUsage(session: SessionContext): boolean {
  return hasModuleAccess(session, "fleet") || hasModuleAccess(session, "scheduling") || canExportReports(session);
}

/** Ставить отметки: «изменять» автопарк или планирование туров (с биллингом). */
export function canEditUsage(session: SessionContext): boolean {
  return canEditModule(session, "fleet") || canEditModule(session, "scheduling");
}

export type KepgeoState = "ok" | "off" | "unavailable";

export interface UsageData {
  month: string;
  today: string;
  calendar: MonthDay[];
  workdays: number;
  grid: UsageGrid;
  kepgeo: KepgeoState;
  /** Нет земли ни у локации, ни у компании — праздники не учтены. */
  federalStateMissing: boolean;
  /** Месяц начинается раньше плана туров: «automatisch ab …». */
  planSinceNote: string | null;
  /** Область — вся фирма (головная компания). */
  companyScope: boolean;
  /**
   * Машины без «в парке с», заведённые в системе ПОСЛЕ месяца: на листе их нет,
   * хотя ездили они, скорее всего, и тогда (импортированный парк). Экран и файл
   * называют причину вместо «машин пока нет».
   */
  hiddenFromCreated: number;
  /** Машин без журнала закреплений, у которых E по плану взят от сегодняшнего водителя. */
  planDriverFallback: number;
  /** «Stand <дата>» — последний посчитанный день (вчера) текущего месяца; null — месяц прошёл или ещё ничего не посчитано. */
  standDay: string | null;
}

/** Организации области: из головной компании — все её локации, из депо — только депо. */
async function scopeOrgIds(admin: Admin, session: SessionContext): Promise<{ orgIds: string[]; companyScope: boolean }> {
  const org = session.organization!;
  const companyId = session.company?.id ?? org.parent_id ?? org.id;
  if (org.id !== companyId) return { orgIds: [org.id], companyScope: false };
  const { data } = await admin.rpc("company_org_ids", { p_company: companyId });
  return { orgIds: [...new Set([companyId, ...((data ?? []) as string[])])], companyScope: true };
}

const chunks = <T,>(xs: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

type VehicleRow = {
  id: string;
  organization_id: string;
  plate_number: string;
  fleet_number: string;
  in_fleet_since: string | null;
  created_at: string;
  archived_at: string | null;
  is_archived: boolean;
  assigned_employee_id: string | null;
  status: string;
};

/**
 * Пробег по дням из KEPgeo за месяц — одним вызовом (месяц ≤ 92 дней провайдера).
 * Нет KEPgeo у фирмы — "off" (примечание не нужно); не ответил, наблюдатель без
 * сессии поддержки (его запросы тратят лимит фирмы) — "unavailable", E только по
 * плану и отметкам. Ошибкой экрана это не становится никогда.
 */
async function kepgeoKm(
  admin: Admin,
  session: SessionContext,
  orgIds: string[],
  since: string,
  until: string,
): Promise<{ state: KepgeoState; km: Map<string, number> }> {
  const km = new Map<string, number>();
  const org = session.organization!;
  const connOrgId = session.company?.id ?? org.parent_id ?? org.id;
  try {
    if (!(await kepgeoEnabledFor(connOrgId))) return { state: "off", km };
    const { data: conn } = await admin
      .from("telematics_connections")
      .select("provider, enabled, config")
      .eq("organization_id", connOrgId)
      .maybeSingle();
    if (!conn || !conn.enabled || conn.provider !== "kepgeo") return { state: "off", km };
    if (!canQueryProvider(session)) return { state: "unavailable", km };
    if (since > until) return { state: "ok", km };
    const call = createKepgeoCall(
      (conn.config ?? {}) as TelematicsConfig,
      await parseCreds(connOrgId),
      { userId: session.userId, email: session.email },
      30_000,
    );
    const qs = new URLSearchParams({ since, until, tz: org.timezone || "Europe/Berlin" });
    const [response, positions] = await Promise.all([
      call("GET", `/v1/summary/daily?${qs.toString()}`),
      admin.from("vehicle_positions").select("external_id, vehicle_id").in("organization_id", orgIds).limit(5000),
    ]);
    const vehicleOf = new Map<string, string>();
    for (const p of (positions.data ?? []) as { external_id: string; vehicle_id: string | null }[]) {
      if (p.vehicle_id) vehicleOf.set(p.external_id, p.vehicle_id);
    }
    for (const r of parseDaily(response.body).rows) {
      const vid = vehicleOf.get(r.vehicleId);
      if (!vid) continue;
      const key = cellKey(vid, r.day);
      km.set(key, (km.get(key) ?? 0) + r.distanceKm);
    }
    return { state: "ok", km };
  } catch (e) {
    console.warn("[fleet-usage kepgeo]", e instanceof Error ? e.message : e);
    return { state: "unavailable", km };
  }
}

/** Лист месяца. `month` уже проверен (`resolveMonth`). */
export async function loadUsage(session: SessionContext, month: string): Promise<UsageData> {
  const org = session.organization!;
  const tz = org.timezone || "Europe/Berlin";
  const today = todayIn(tz);
  const week: VacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const state = resolveFederalState(org, session.company);
  const calendar = monthCalendar(month, week, state);
  const { first, last } = monthBounds(month);
  const admin = createAdminClient();
  const { orgIds, companyScope } = await scopeOrgIds(admin, session);

  // Машины области и туры области — одной волной. Парк — десятки, максимум
  // сотни строк; постранично на всякий случай.
  // Туры — от водителя (водитель — якорь, v0.19): `vehicles.tour_id` с тех пор никто не
  // ведёт, в форме машины поля тура нет. Нужны туры с ответственным — и архивные тоже
  // (у них ответственный обычно снят архивом, но строку не теряем).
  const [vehiclesRes, toursRes] = await Promise.all([
    readAll<VehicleRow>((a, b) =>
      admin
        .from("vehicles")
        .select("id, organization_id, plate_number, fleet_number, in_fleet_since, created_at, archived_at, is_archived, assigned_employee_id, status")
        .in("organization_id", orgIds)
        .order("created_at")
        .order("id")
        .range(a, b),
    ),
    readAll<{ id: string; organization_id: string; assigned_employee_id: string | null }>((a, b) =>
      admin
        .from("tours")
        .select("id, organization_id, assigned_employee_id")
        .in("organization_id", orgIds)
        .not("assigned_employee_id", "is", null)
        .order("tour_number")
        .order("id")
        .range(a, b),
    ),
  ]);
  if (vehiclesRes.error) throw new Error(`fleet_usage_vehicles: ${vehiclesRes.error.message}`);
  if (toursRes.error) throw new Error(`fleet_usage_tours: ${toursRes.error.message}`);
  const toursByHolder = new Map<string, string[]>();
  for (const tr of toursRes.data) {
    if (!tr.assigned_employee_id) continue;
    const list = toursByHolder.get(tr.assigned_employee_id) ?? [];
    list.push(tr.id);
    toursByHolder.set(tr.assigned_employee_id, list);
  }
  const rows = vehiclesRes.data;
  const all: (UsageVehicle & { status: string; orgId: string; driver: string | null })[] = [];
  for (const v of rows) {
    // Архив без даты (старые строки) — когда ушла, неизвестно: строкой не выводим.
    if (v.is_archived && !v.archived_at) continue;
    const fromCreated = !v.in_fleet_since;
    all.push({
      id: v.id,
      plate: v.plate_number,
      fleetNumber: v.fleet_number,
      fromDay: v.in_fleet_since ?? dateIn(v.created_at, tz),
      fromCreated,
      untilDay: v.archived_at ? dateIn(v.archived_at, tz) : null,
      driver: v.assigned_employee_id,
      status: v.status,
      orgId: v.organization_id,
    });
  }
  const vehicles = vehiclesInMonth(all, calendar).sort((a, b) => comparePlates(a.plate, b.plate) || a.id.localeCompare(b.id));
  const shown = new Set(vehicles.map((v) => v.id));
  const hiddenFromCreated = all.filter((v) => v.fromCreated && !shown.has(v.id) && v.fromDay > last).length;
  const ids = vehicles.map((v) => v.id);
  const until = last < today ? last : today;

  // План туров — по водителю на тот день (plan.ts). Доску грузим по локациям машин
  // листа и туров их нынешних водителей: водитель обычно ездит в своей локации.
  const planFrom = first > PLAN_SINCE ? first : PLAN_SINCE;
  const currentDrivers = new Set(vehicles.map((v) => v.driver).filter((d): d is string => Boolean(d)));
  const tourOrgs = [
    ...new Set([
      ...vehicles.map((v) => v.orgId),
      ...toursRes.data.filter((tr) => tr.assigned_employee_id && currentDrivers.has(tr.assigned_employee_id)).map((tr) => tr.organization_id),
    ]),
  ];

  // События — от начала окна (с запасом на пояс) и БЕЗ верхней границы: статус на
  // начало дня без событий в окне даёт `previous_status` первого события ПОСЛЕ него
  // (ремонт с июля по сентябрь → август W), а без событий вовсе — текущий статус.
  // Раньше начала окна история не нужна. Фильтр — по машинам (событие едет с машиной
  // при переезде, но машина из области могла оставить события в чужой организации).
  const startUtc = new Date(Date.parse(`${first}T00:00:00Z`) - 2 * 86_400_000).toISOString();
  const [eventChunks, marks, assignmentChunks, tourDays, kepgeo] = await Promise.all([
    Promise.all(
      chunks(ids, 100).map((part) =>
        readAll<{ vehicle_id: string; previous_status: string | null; new_status: string; created_at: string }>((a, b) =>
          admin
            .from("vehicle_status_events")
            .select("vehicle_id, previous_status, new_status, created_at")
            .in("vehicle_id", part)
            .gte("created_at", startUtc)
            .order("created_at")
            .order("id")
            .range(a, b),
        ),
      ),
    ),
    Promise.all(
      chunks(ids, 100).map((part) =>
        readAll<{ id: string; vehicle_id: string; day: string; code: UsageCode | null; created_at: string }>((a, b) =>
          admin
            .from("vehicle_day_marks")
            .select("id, vehicle_id, day, code, created_at")
            .in("vehicle_id", part)
            .gte("day", first)
            .lte("day", last)
            .order("created_at")
            .order("id")
            .range(a, b),
        ),
      ),
    ),
    // Журнал закреплений машин листа — целиком: отрезок «с начала времён» (150) и
    // закрепление, начатое до месяца, отвечают за дни месяца так же, как новые.
    Promise.all(
      chunks(planFrom <= until ? ids : [], 100).map((part) =>
        readAll<{ vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }>((a, b) =>
          admin
            .from("vehicle_assignments")
            .select("vehicle_id, employee_id, assigned_at, released_at, start_known")
            .in("vehicle_id", part)
            .order("vehicle_id")
            .order("assigned_at")
            .order("id")
            .range(a, b),
        ),
      ),
    ),
    planFrom <= until && ids.length
      ? Promise.all(tourOrgs.map((o) => loadTourDays(admin as unknown as TourDb, o, planFrom, until, today, week, tz)))
      : Promise.resolve([]),
    ids.length ? kepgeoKm(admin, session, orgIds, first, until) : Promise.resolve({ state: "ok" as KepgeoState, km: new Map<string, number>() }),
  ]);
  const eventErr = eventChunks.find((e) => e.error);
  if (eventErr?.error) throw new Error(`fleet_usage_status: ${eventErr.error.message}`);
  const events = { data: eventChunks.flatMap((e) => e.data) };
  const markErr = marks.find((m) => m.error);
  if (markErr?.error) throw new Error(`fleet_usage_marks: ${markErr.error.message}`);
  const assignErr = assignmentChunks.find((m) => m.error);
  if (assignErr?.error) throw new Error(`fleet_usage_assignments: ${assignErr.error.message}`);

  // W: в любой момент рабочего дня до сегодня — «в ремонте» или «не на ходу».
  const byVehicle = new Map<string, StatusEvent[]>();
  for (const e of events.data) {
    const list = byVehicle.get(e.vehicle_id) ?? [];
    list.push({ createdAt: e.created_at, previousStatus: e.previous_status, newStatus: e.new_status });
    byVehicle.set(e.vehicle_id, list);
  }
  const dayCache = new Map<string, string>();
  const dayOf = (iso: string) => {
    let d = dayCache.get(iso);
    if (!d) dayCache.set(iso, (d = dateIn(iso, tz)));
    return d;
  };
  const workshop = new Set<string>();
  for (const v of vehicles) {
    const ev = byVehicle.get(v.id) ?? [];
    for (const d of calendar) {
      if (d.kind !== "work" || d.day > today || d.day < v.fromDay || (v.untilDay && d.day > v.untilDay)) continue;
      const st = vehicleStatusesOnDay(ev, d.day, dayOf, v.status);
      if (st.has("in_maintenance") || st.has("out_of_service")) workshop.add(cellKey(v.id, d.day));
    }
  }

  // E по плану: водитель машины на этот день — по журналу закреплений; его туры
  // (архивные — тоже, доска отдаёт прошедшие дни и по ним).
  const spansOf = new Map<string, AssignmentSpan[]>();
  for (const a of assignmentChunks.flatMap((c) => c.data)) {
    const list = spansOf.get(a.vehicle_id) ?? [];
    list.push({ employeeId: a.employee_id, assignedAt: a.assigned_at, releasedAt: a.released_at, startKnown: a.start_known });
    spansOf.set(a.vehicle_id, list);
  }
  const planWorkdays = calendar.filter((d) => d.kind === "work" && d.day >= planFrom && d.day <= until).map((d) => d.day);
  const bounds = new Map(
    planWorkdays.map((d) => [d, { from: localToUtcIso(`${d}T00:00`, tz), to: localToUtcIso(`${addDays(d, 1)}T00:00`, tz) }]),
  );
  const planVehicles: PlanVehicle[] = vehicles.map((v) => ({
    id: v.id,
    currentDriver: v.driver,
    spans: spansOf.get(v.id) ?? [],
    days: planWorkdays.filter((d) => inFleet(v, d)),
  }));
  const plan = vehiclePlanDays({ vehicles: planVehicles, bounds, tourDays: tourDays.flat(), toursByHolder });
  const planned = plan.planned;

  const markRows: UsageMarkRow[] = marks.flatMap((m) =>
    m.data.map((r) => ({ id: r.id, vehicleId: r.vehicle_id, day: r.day, code: r.code, createdAt: r.created_at })),
  );

  const grid = buildUsageGrid({
    calendar,
    today,
    vehicles,
    marks: markRows,
    km: kepgeo.km,
    workshop,
    planned,
  });

  return {
    month,
    today,
    calendar,
    workdays: workdayCount(calendar),
    grid,
    kepgeo: kepgeo.state,
    federalStateMissing: state === null,
    planSinceNote: first < PLAN_SINCE ? PLAN_SINCE : null,
    companyScope,
    hiddenFromCreated,
    // Число машин, а не дней; только те, у кого запасной водитель дал хоть один E.
    planDriverFallback: plan.fallbackVehicles.size,
    standDay: month === today.slice(0, 7) && addDays(today, -1) >= first ? addDays(today, -1) : null,
  };
}
