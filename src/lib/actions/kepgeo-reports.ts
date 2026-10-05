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
import { DAILY_MAX_DAYS, knownLiters, parseDaily, periodDays, type DailyRow } from "@/lib/telematics/kepgeo-daily";
import { daySegments, type DaySegment, type DriverDayRow } from "@/lib/telematics/kepgeo-drivers";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { addDays } from "@/lib/fuel-audit/period";
import { readAll } from "@/lib/supabase/paged";
import { createAdminClient } from "@/lib/supabase/admin";

// ── Отчёт «по дням» (владелец 30.09, вариант C) ─────────────────────────────

/** Посуточная сводка — до 92 отчётов Traccar на запрос: таймаут длиннее. */
const DAILY_TIMEOUT_MS = 55_000;
/**
 * Бюджет деления дней с передачей — в ЗАПРОСАХ к провайдеру, а не в днях (QA 05.10, T1).
 * Каждый день — по запросу `/v1/summary` на отрезок (два-три), а окно `read` у фирмы
 * одно на всех: 60 в минуту. Прежний лимит «60 дней» давал 120–180 запросов, провайдер
 * отвечал 429, дни оставались целыми вразнобой, и коллеги в ту же минуту получали
 * «слишком много запросов» в истории и событиях. 35 — с запасом под суточную сводку
 * и под работу коллег. Сверх бюджета, по времени или после первого 429 день остаётся
 * целым за поздним водителем, а экран говорит, сколько таких дней (`unsplitDays`).
 */
const SPLIT_CALL_BUDGET = 35;
const SPLIT_PARALLEL = 3;
/** Делим, пока весь запрос укладывается с запасом в предел страницы (`maxDuration = 60`). */
const SPLIT_TIME_BUDGET_MS = 35_000;
const ASSIGNMENT_IDS_PER_REQUEST = 100;

export interface FleetDailyResult {
  /** День машины или его часть с одним водителем (день с передачей — две строки). */
  rows: DriverDayRow[];
  clamped: Record<string, string>;
  /** veh_N → госномер по полю зрения (компания — все её организации, депо — свои). */
  plates: Record<string, string>;
  /** id сотрудника → имя: все, кто отвечал за машины в периоде (владелец 05.10). */
  driverNames: Record<string, string>;
  /** veh_N, сшитые с машиной парка; остальные — «нет в автопарке». */
  inFleet: string[];
  /**
   * Дни с передачей, которые НЕ поделены (бюджет запросов, время, отказ провайдера):
   * целиком за поздним водителем. Экран называет их число — иначе обещание «день с
   * передачей делится по времени» молча не выполнялось бы.
   */
  unsplitDays: number;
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
  const startedAt = Date.now();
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
  const parsed = parseDaily(response.body);
  const dailyRows = isDepotScope(orgId, ctx.connOrgId) ? parsed.rows.filter((r) => r.vehicleId in plates) : parsed.rows;
  const clamped: Record<string, string> = {};
  for (const id of new Set(dailyRows.map((r) => r.vehicleId))) if (parsed.clamped[id]) clamped[id] = parsed.clamped[id];

  // Водитель — кто отвечал за машину в момент поездки (владелец 05.10): журнал
  // закреплений, общее правило продукта. Раньше все дни подписывались НЫНЕШНИМ
  // водителем (KW BL 21 на 30.09 — Victorin вместо Gheorghe Grecu).
  // Сервисным ключом после гарда и по машинам поля зрения, БЕЗ фильтра организации:
  // переезд машины между депо оставляет старые отрезки в прежней организации, и с
  // фильтром у машины не нашлось бы ни одного — правило откатилось бы к нынешнему
  // водителю на все дни, тот же баг, только тихий (прогулка 05.10, находка 3).
  const admin = createAdminClient();
  const vehicleIds = [...new Set(vehicleOf.values())];
  const [vehiclesRes, spansRes] = await Promise.all([
    vehicleIds.length
      ? admin.from("vehicles").select("id, assigned_employee_id").in("id", vehicleIds).limit(vehicleIds.length)
      : Promise.resolve({ data: [] as { id: string; assigned_employee_id: string | null }[] }),
    loadSpans(admin, vehicleIds),
  ]);
  const currentOf = new Map(((vehiclesRes.data ?? []) as { id: string; assigned_employee_id: string | null }[]).map((v) => [v.id, v.assigned_employee_id]));

  // Границы суток — в том же поясе, что ушёл провайдеру (`tz`), один раз на день.
  const bounds = new Map<string, { from: string; to: string }>();
  for (const r of dailyRows) {
    if (!bounds.has(r.day)) bounds.set(r.day, { from: localToUtcIso(`${r.day}T00:00`, tz), to: localToUtcIso(`${addDays(r.day, 1)}T00:00`, tz) });
  }
  const now = Date.now();
  const rows: DriverDayRow[] = [];
  const splits: { row: DailyRow; segments: DaySegment[]; whole: string | null }[] = [];
  for (const r of dailyRows) {
    const vid = vehicleOf.get(r.vehicleId);
    if (!vid) {
      rows.push({ ...r, driverId: null, split: false });
      continue;
    }
    const b = bounds.get(r.day)!;
    const spans = spansRes.get(vid) ?? [];
    const fallback = currentOf.get(vid) ?? null;
    // Будущая часть сегодняшних суток не делится: провайдер её и не считал.
    const until = new Date(Math.min(Date.parse(b.to), now)).toISOString();
    const segments = daySegments(spans, b.from, until > b.from ? until : b.to, fallback);
    if (segments.length === 1 || r.distanceKm <= 0) {
      const whole = segments.length === 1 ? segments[0].employeeId : driverOfVehicleOnDay(spans, b.from, b.to, fallback);
      rows.push({ ...r, driverId: whole, split: false });
    } else {
      splits.push({ row: r, segments, whole: driverOfVehicleOnDay(spans, b.from, b.to, fallback) });
    }
  }

  // День с передачей делим по её моменту (владелец: «один проехал 20 км, второй 70»):
  // километры и литры отрезка — `/v1/summary` с границами по времени. Сверх бюджета,
  // по времени или при отказе провайдера день остаётся целым за поздним водителем
  // (общее правило), строка помечена `split: false` — честнее, чем выдумать деление;
  // сколько таких дней, экран говорит строкой (`unsplitDays`).
  let unsplitDays = 0;
  const keepWhole = (s: (typeof splits)[number]) => {
    rows.push({ ...s.row, driverId: s.whole, split: false });
    unsplitDays++;
  };
  let calls = 0;
  const queue: typeof splits = [];
  for (const s of splits) {
    if (calls + s.segments.length <= SPLIT_CALL_BUDGET) {
      queue.push(s);
      calls += s.segments.length;
    } else keepWhole(s);
  }
  let stop = false;
  for (let i = 0; i < queue.length; i += SPLIT_PARALLEL) {
    const batch = queue.slice(i, i + SPLIT_PARALLEL);
    // Провайдер уже сказал «хватит» (429) или время вышло — остальное не трогаем.
    if (stop || Date.now() - startedAt > SPLIT_TIME_BUDGET_MS) {
      batch.forEach(keepWhole);
      continue;
    }
    const parts = await Promise.all(batch.map((s) => splitDay(ctx.call, s.row, s.segments)));
    batch.forEach((s, k) => {
      const got = parts[k];
      if (got.rateLimited) stop = true;
      if (got.rows) rows.push(...got.rows);
      else keepWhole(s);
    });
  }
  rows.sort((a, b) => a.vehicleId.localeCompare(b.vehicleId) || a.day.localeCompare(b.day));

  // Имена — всех водителей периода, не только нынешних; у депо в том числе людей
  // прежней локации машины (отрезки до переезда): это история машины компании.
  const driverIds = [...new Set(rows.map((r) => r.driverId).filter((x): x is string => Boolean(x)))];
  const { data: people } = driverIds.length
    ? await admin.from("employees").select("id, full_name").in("id", driverIds).limit(driverIds.length)
    : { data: [] };
  const driverNames: Record<string, string> = {};
  for (const p of (people ?? []) as { id: string; full_name: string | null }[]) driverNames[p.id] = p.full_name ?? "";

  return { rows, clamped, plates, driverNames, inFleet, unsplitDays, since, until };
}

/** Отрезки журнала закреплений по машинам — страницами, растущая таблица. */
async function loadSpans(admin: ReturnType<typeof createAdminClient>, vehicleIds: string[]): Promise<Map<string, AssignmentSpan[]>> {
  const out = new Map<string, AssignmentSpan[]>();
  for (let i = 0; i < vehicleIds.length; i += ASSIGNMENT_IDS_PER_REQUEST) {
    const part = vehicleIds.slice(i, i + ASSIGNMENT_IDS_PER_REQUEST);
    const { data, error } = await readAll<{ vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }>((a, b) =>
      admin
        .from("vehicle_assignments")
        .select("vehicle_id, employee_id, assigned_at, released_at, start_known")
        .in("vehicle_id", part)
        .order("vehicle_id")
        .order("assigned_at")
        .order("id")
        .range(a, b),
    );
    // Журнал не прочитался — не подставляем нынешнего водителя молча на все дни:
    // отказ объяснимой ошибкой лучше уверенной неправды в отчёте.
    if (error) throw new ActionError("kgRepDriversFailed");
    for (const r of data) {
      const list = out.get(r.vehicle_id) ?? [];
      list.push({ employeeId: r.employee_id, assignedAt: r.assigned_at, releasedAt: r.released_at, startKnown: r.start_known });
      out.set(r.vehicle_id, list);
    }
  }
  return out;
}

/**
 * Части дня с передачей: `/v1/summary` по машине на каждый отрезок. `rows: null` —
 * деление не удалось (отказ, пустой ответ), день остаётся целым; `rateLimited` —
 * провайдер ответил 429, дальше делить в этом запросе нельзя.
 */
async function splitDay(
  call: (method: "GET", path: string) => Promise<{ body: unknown }>,
  row: DailyRow,
  segments: DaySegment[],
): Promise<{ rows: DriverDayRow[] | null; rateLimited: boolean }> {
  try {
    const parts: DriverDayRow[] = [];
    for (const seg of segments) {
      const qs = new URLSearchParams({ since: seg.from, until: seg.to, vehicle: row.vehicleId });
      const { body } = await call("GET", `/v1/summary?${qs.toString()}`);
      const list = body && typeof body === "object" && Array.isArray((body as { summary?: unknown }).summary)
        ? ((body as { summary: Record<string, unknown>[] }).summary)
        : [];
      const hit = list.find((x) => x.vehicleId === row.vehicleId) ?? null;
      const km = hit && typeof hit.distanceKm === "number" && Number.isFinite(hit.distanceKm) ? hit.distanceKm : 0;
      const spent = hit && typeof hit.spentFuelLiters === "number" && Number.isFinite(hit.spentFuelLiters) ? hit.spentFuelLiters : null;
      parts.push({ vehicleId: row.vehicleId, day: row.day, distanceKm: km, liters: knownLiters(km, spent), driverId: seg.employeeId, split: true });
    }
    // Ничего не проехал ни один отрезок, а за сутки пробег есть — ответ противоречив.
    if (row.distanceKm > 0 && parts.every((p) => p.distanceKm === 0)) return { rows: null, rateLimited: false };
    // Отрезок без пробега строкой не показываем: у сменщика, принявшего машину вечером,
    // строка «0 km» только шумит.
    const moved = parts.filter((p) => p.distanceKm > 0);
    return { rows: moved.length ? moved : null, rateLimited: false };
  } catch (e) {
    console.error("[kepgeo-reports] split day:", row.vehicleId, row.day, e instanceof Error ? e.message : e);
    return { rows: null, rateLimited: e instanceof KepgeoApiError && e.status === 429 };
  }
}
