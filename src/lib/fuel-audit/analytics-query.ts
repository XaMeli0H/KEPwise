// src/lib/fuel-audit/analytics-query.ts — данные экрана «Аналитика» (§ 7, экран 3).
//
// ЭКРАН НИЧЕГО НЕ ПИШЕТ (решение 26): здесь только выборки. Ни настроек, ни находок,
// ни привязок отсюда не создаётся — иначе у права «просмотр» и у организации в режиме
// чтения открытие страницы молча отказывало бы.
//
// Цифры — ПО ВСЕЙ КОМПАНИИ (230, решение владельца 2): топливо одно на фирму, и суммы,
// литры и расход считаются по машинам всех её локаций, фильтра по локации нет. Группа
// сравнения при этом по-прежнему режется локацией машины (решение 46, прогулка п. 8):
// ключ группы несёт `organization_id` машины — тем же ключом, что у правила A11.
//
// ДВА КЛИЕНТА — НАМЕРЕННО (тот же порядок, что у «Подробнее» аудита):
//   • данные топлива (заправки, находки, настройки) — сессией человека под головой
//     компании: их держит RLS топлива (`fuel_read_company_ids`);
//   • машины, одометр, закрепления и маршруты водителей — служебным клиентом
//     `companyScope`: они живут в депо, которые RLS человеку другой локации не отдаёт.
//     Гард «Топливо» — первой строкой `companyScope`, каждый запрос ограничен локациями
//     компании ТЕКУЩЕЙ сессии.
//
// Ожидание пробега экран НЕ пересчитывает (решение 57): доска планирования читает
// отпуска и больничные, а они роли «топливо» закрыты (ст. 9 DSGVO), и пересобранное
// здесь ожидание вышло бы завышенным без единой ошибки в логе. Эффективный водитель
// берётся по закреплениям машины, а не по доске.
//
// Растущие таблицы (заправки, точки одометра) — только `readAll` с `.order()`/`.range()`:
// PostgREST отдаёт первую тысячу строк со статусом 200, и год «Динамики» молча потерял
// бы половину.
import { lineNet } from "./line-net";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { requireFuelRead, companyScope, type CompanyScope } from "./finding-details-server";
import { fuelOrgId } from "./fuel-org";
import type { SessionContext } from "@/types/database";
import { median } from "@/lib/stats/quantiles";
import { dateIn } from "@/lib/i18n/datetime";
import { parseAuditSettings } from "./audit-settings";
import { buildIntervals, consumptionForPeriod, type FuelRow, type OdoPoint } from "./consumption";
import { effectiveDriverId, groupKeyOf, buildGroups, type GroupMember } from "./groups";
import { localToUtcIso } from "./normalize";
import { addDays, invoicePeriodFor, previousPeriod, sameLastYear, type Period } from "./period";
import { getTransactions } from "./query";
import { toNum, toNumOrNull } from "./recompute-diff";
import { summarize, type Totals } from "./totals";
import type { FuelProduct, VehicleFuelType, VehicleType } from "@/types/database";

/**
 * Тип маршрута водителя. Повторяем union из `employees.route_type` вместо импорта из
 * `src/lib/actions/employees.ts`: тот модуль — server actions («use server»), и тянуть
 * его в модуль чтения ради одного типа значило бы тянуть за собой все его действия.
 */
export type RouteType = "via_depot" | "direct_home";

// ── Адрес экрана ─────────────────────────────────────────────────────────────

/** Вкладки групп. Площадки среди них нет: решение 46 (локация уже входит в ключ группы). */
export type GroupTab = "model" | "type" | "route";
export const GROUP_TABS: GroupTab[] = ["model", "type", "route"];

/** С чем сравнивать период: предыдущий или тот же год назад. */
export type CompareMode = "prev" | "last_year";
const COMPARE_MODES: CompareMode[] = ["prev", "last_year"];

export function parseGroupTab(raw: string | null | undefined): GroupTab {
  return GROUP_TABS.includes(raw as GroupTab) ? (raw as GroupTab) : "model";
}

export function parseCompare(raw: string | null | undefined): CompareMode {
  return COMPARE_MODES.includes(raw as CompareMode) ? (raw as CompareMode) : "prev";
}

/** Период сравнения по переключателю: обе функции уже есть в period.ts. */
export function comparisonPeriod(period: Period, mode: CompareMode): Period {
  return mode === "last_year" ? sameLastYear(period) : previousPeriod(period);
}

/**
 * Адрес «Аналитики» с периодом, вкладкой и сравнением. Период живёт в адресе, как на
 * «Заправках» и «Аудите»: ссылкой делятся, «назад» возвращает туда же, и смена вкладки
 * не увозит человека молча на текущую половину месяца.
 */
export function analyticsHref(period: Period, tab: GroupTab = "model", cmp: CompareMode = "prev"): string {
  const params = new URLSearchParams({ preset: period.preset, anchor: period.from });
  if (period.preset === "custom") {
    params.set("from", period.from);
    params.set("to", period.to);
  }
  if (tab !== "model") params.set("tab", tab);
  if (cmp !== "prev") params.set("cmp", cmp);
  return `/fuel/analytics?${params}`;
}

// ── Типы экрана ──────────────────────────────────────────────────────────────

export type AnalyticsVehicle = {
  id: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  vehicleType: VehicleType;
  /** Продукт машины: у каждого свой расход и своя медиана (решение 1). */
  product: FuelProduct;
  /** `route_type` эффективного водителя периода; null — водителя нет или маршрут не задан. */
  routeType: RouteType | null;
  /** л/100 км (кВт·ч/100 км у электро) за период; null — считать не из чего. */
  consumption: number | null;
  /** Расход посчитан по пропорции или по части периода — на экране «≈». */
  estimated: boolean;
  /** Находка «показание не растёт» за период: из медиан и границ машина исключена (§ 5.5). */
  odoDoubt: boolean;
  /** Ключ группы сравнения A11 или null — признаков не хватает. */
  groupKey: string | null;
  /** Локация машины (`vehicles.organization_id`): от неё зависит, куда ведёт номер. */
  locationId: string;
  /** Название локации машины, если она НЕ текущая; null — машина здесь. */
  locationName: string | null;
};

export type PeriodStats = {
  totals: Totals;
  /** Медиана расхода парка по основному продукту; null — считать не из чего. */
  medianConsumption: number | null;
  /** Есть ли за период живые заправки: от этого зависит, показывать ли дельту (решение 56). */
  hasData: boolean;
};

export type AnalyticsGaps = {
  /** Живых машин в парке — знаменатель остальных чисел. */
  vehicles: number;
  withConsumption: number;
  /** Машин, которым не с кем сравниться: группы нет вовсе или она меньше порога. */
  notComparable: number;
  noRouteType: number;
  groupMinSize: number;
  /** Есть ли данные за тот же период прошлого года — запасное сравнение (решение 53). */
  lastYearHasData: boolean;
};

/** Точка «Динамики»: половина счёта с её деньгами и литрами основного продукта. */
export type HalfPoint = { from: string; to: string; netAmount: number; liters: number };

export type Analytics = {
  /** Основной продукт парка: в нём считаются медианы и литры «Динамики». */
  product: FuelProduct;
  vehicles: AnalyticsVehicle[];
  current: PeriodStats;
  comparison: PeriodStats;
  series: HalfPoint[];
  gaps: AnalyticsGaps;
};

// ── Выборки ──────────────────────────────────────────────────────────────────

/**
 * Запас окна вокруг периода — как у пересчёта находок и блока «почему расхода ещё нет»:
 * обход одометра месячный, и соседняя точка с любой стороны в такое окно попадает всегда.
 * Читать всю историю нельзя: телематика пишет десятки точек в месяц на машину.
 */
const WINDOW_MARGIN_DAYS = 62;

/** Полумесяцев в «Динамике» — год счетов Hoyer. */
const SERIES_HALVES = 24;

type VehicleRow = {
  id: string;
  organization_id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  vehicle_type: VehicleType;
  fuel_type: VehicleFuelType;
};

type AssignmentRow = {
  employee_id: string;
  vehicle_id: string;
  assigned_at: string;
  released_at: string | null;
  start_known: boolean;
};

type OdoRow = { vehicle_id: string; odometer: number | string; recorded_at: string; source: string };
type WindowTxRow = { vehicle_id: string | null; liters: number | string; product: FuelProduct; occurred_at: string };
type SeriesTxRow = {
  occurred_local: string;
  liters: number | string;
  product: FuelProduct;
  net_amount: number | string | null;
  doc_statement_id: string | null;
  doc_net_amount: number | string | null;
  voided_at: string | null;
};

type Db = Awaited<ReturnType<typeof createClient>>;
/** Служебный клиент `companyScope` — только с фильтром по локациям компании. */
type ScopeDb = CompanyScope["db"];

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-analytics ${what}: ${error.message}`);
}

/** Продукт машины по её типу топлива: у каждого продукта свой расход и своя медиана. */
function vehicleProduct(fuelType: VehicleFuelType): FuelProduct {
  return fuelType === "electric" ? "electric" : fuelType === "petrol" ? "petrol" : "diesel";
}

/** Дни периода включительно — по ним считается эффективный водитель. */
function daysOf(period: Period): string[] {
  const days: string[] = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Двадцать четыре половины счёта, заканчивающиеся той, в которую попал день. */
function halvesEndingAt(day: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let half = invoicePeriodFor(day);
  for (let i = 0; i < SERIES_HALVES; i++) {
    out.unshift(half);
    half = invoicePeriodFor(addDays(half.from, -1));
  }
  return out;
}

/**
 * Расход каждой машины за период: точки одометра окна → интервалы → доля периода.
 * Заправки читаются по ОКНУ, а не по периоду: интервал может начинаться раньше, и
 * заправка внутри него тоже (та же граница, что у движка находок).
 */
async function consumptionByVehicle(
  supabase: Db,
  scope: CompanyScope,
  head: string,
  tz: string,
  period: Period,
  vehicles: VehicleRow[],
): Promise<Map<string, { consumption: number | null; estimated: boolean }>> {
  const fromAt = localToUtcIso(`${addDays(period.from, -WINDOW_MARGIN_DAYS)}T00:00`, tz);
  const toAt = localToUtcIso(`${addDays(period.to, 1 + WINDOW_MARGIN_DAYS)}T00:00`, tz);
  const periodFromAt = localToUtcIso(`${period.from}T00:00`, tz);
  const periodToAt = localToUtcIso(`${addDays(period.to, 1)}T00:00`, tz);

  const [points, txs] = await Promise.all([
    readAll<OdoRow>((from, to) =>
      scope.db
        .from("vehicle_odometer_entries")
        .select("vehicle_id, odometer, recorded_at, source")
        // Аннулированную точку расход не видит (решение 12) — иначе опечатка «999 999 км»
        // осталась бы в медиане всей группы. Точки — по всем локациям компании.
        .in("organization_id", scope.orgIds)
        .is("voided_at", null)
        .gte("recorded_at", fromAt)
        .lt("recorded_at", toAt)
        .order("vehicle_id")
        .order("recorded_at")
        .order("id")
        .range(from, to),
    ),
    readAll<WindowTxRow>((from, to) =>
      supabase
        .from("fuel_transactions")
        .select("vehicle_id, liters, product, occurred_at")
        // Все заправки фирмы лежат в голове (230) — других «где-то ещё» нет.
        .eq("organization_id", head)
        .is("voided_at", null)
        .gte("occurred_at", fromAt)
        .lt("occurred_at", toAt)
        .order("occurred_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  failed("odometer", points.error);
  failed("window transactions", txs.error);

  const pointsByVehicle = new Map<string, OdoPoint[]>();
  for (const p of points.data) {
    const list = pointsByVehicle.get(p.vehicle_id) ?? [];
    list.push({ recordedAt: p.recorded_at, odometer: toNum(p.odometer), source: p.source });
    pointsByVehicle.set(p.vehicle_id, list);
  }
  const rowsByVehicle = new Map<string, FuelRow[]>();
  for (const r of txs.data) {
    if (!r.vehicle_id) continue;
    const list = rowsByVehicle.get(r.vehicle_id) ?? [];
    list.push({ occurredAt: r.occurred_at, liters: toNum(r.liters), product: r.product });
    rowsByVehicle.set(r.vehicle_id, list);
  }

  const out = new Map<string, { consumption: number | null; estimated: boolean }>();
  for (const v of vehicles) {
    const points = pointsByVehicle.get(v.id) ?? [];
    // Одна точка расхода не даёт: интервал считается между двумя (consumption.ts).
    if (points.length < 2) {
      out.set(v.id, { consumption: null, estimated: false });
      continue;
    }
    const intervals = buildIntervals(points, rowsByVehicle.get(v.id) ?? []);
    const period = consumptionForPeriod(intervals, vehicleProduct(v.fuel_type), periodFromAt, periodToAt);
    out.set(v.id, { consumption: period?.consumption ?? null, estimated: period?.estimated ?? false });
  }
  return out;
}

/** Машины с находкой «показание не растёт» за период: из медиан и границ они выбывают. */
async function odoDoubtVehicles(supabase: Db, head: string, period: Period): Promise<Set<string>> {
  const { data, error } = await readAll<{ vehicle_id: string | null }>((from, to) =>
    supabase
      .from("fuel_audit_findings")
      .select("vehicle_id")
      .eq("organization_id", head)
      .eq("rule", "P")
      .eq("resolved_gone", false)
      .lte("period_from", period.to)
      .gte("period_to", period.from)
      .order("id")
      .range(from, to),
  );
  failed("odometer findings", error);
  return new Set(data.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)));
}

/** Есть ли хоть одна живая заправка за период — от этого зависит, будет ли дельта. */
async function hasTransactions(supabase: Db, head: string, period: Period): Promise<boolean> {
  const { count, error } = await supabase
    .from("fuel_transactions")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", head)
    .is("voided_at", null)
    .gte("occurred_local", `${period.from}T00:00`)
    .lt("occurred_local", `${addDays(period.to, 1)}T00:00`);
  failed("last year count", error);
  return (count ?? 0) > 0;
}

/** Маршруты водителей по локациям компании — кусками: длинный `in(...)` адрес не примет. */
async function routeTypes(
  db: ScopeDb,
  orgIds: string[],
  driverIds: string[],
): Promise<{ data: { id: string; route_type: RouteType | null }[]; error: { message: string } | null }> {
  const out: { id: string; route_type: RouteType | null }[] = [];
  for (let i = 0; i < driverIds.length; i += 150) {
    const { data, error } = await db.from("employees").select("id, route_type")
      .in("organization_id", orgIds).in("id", driverIds.slice(i, i + 150));
    if (error) return { data: [], error };
    out.push(...((data ?? []) as { id: string; route_type: RouteType | null }[]));
  }
  return { data: out, error: null };
}

/**
 * Подпись локации машины. У головной без своего имени локации (`location_name`) имени нет —
 * тогда подписываем названием фирмы: «в локации —» человеку ничего не скажет.
 */
function placeName(scope: CompanyScope, orgId: string, companyName: string): string {
  const name = scope.places.get(orgId)?.name ?? "";
  return name || companyName;
}

/**
 * Данные «Аналитики» за период и период сравнения — по всей компании (230). `session` —
 * сессия страницы: гард «Топливо» и граница компании берутся из неё, а не из параметра.
 *
 * Волнами, а не ступенями: запросы друг от друга не зависят, и ступенями экран ждал бы
 * вчетверо дольше (правило оболочки из AGENTS.md действует и для страниц).
 */
export async function getAnalytics(
  session: SessionContext | null,
  tz: string,
  period: Period,
  compare: Period,
): Promise<Analytics> {
  // Гард — до любого чтения: служебный клиент без права «Топливо» не создаётся.
  const s = requireFuelRead(session);
  const [scope, supabase] = await Promise.all([companyScope(s), createClient()]);
  const here = s.organization.id;
  const head = fuelOrgId(s);
  const series = halvesEndingAt(period.to);
  const seriesFrom = series[0].from;
  const seriesTo = series[series.length - 1].to;

  const [vehiclesRes, txCurrent, txCompare, settingsRow, doubtCurrent, doubtCompare, assignmentsRes, seriesRes, lastYearHasData] =
    await Promise.all([
      readAll<VehicleRow>((from, to) =>
        scope.db
          .from("vehicles")
          .select("id, organization_id, fleet_number, plate_number, make, model, vehicle_type, fuel_type")
          // Парк всей компании (решение владельца 2): локации — из `companyScope`.
          .in("organization_id", scope.orgIds)
          // Архивная машина — история, а не парк: её расход сдвинул бы медиану группы,
          // в которой её больше нет.
          .eq("is_archived", false)
          .order("fleet_number")
          .order("id")
          .range(from, to),
      ),
      getTransactions(head, period),
      getTransactions(head, compare),
      // Строки настроек может не быть вовсе (решение 20) — тогда пороги умолчания кода.
      // Пороги одни на фирму — строка головы.
      supabase.from("fuel_audit_settings").select("*").eq("organization_id", head).maybeSingle(),
      odoDoubtVehicles(supabase, head, period),
      odoDoubtVehicles(supabase, head, compare),
      readAll<AssignmentRow>((from, to) =>
        scope.db
          .from("vehicle_assignments")
          .select("employee_id, vehicle_id, assigned_at, released_at, start_known")
          .in("organization_id", scope.orgIds)
          .order("id")
          .range(from, to),
      ),
      readAll<SeriesTxRow>((from, to) =>
        supabase
          .from("fuel_transactions")
          .select("occurred_local, liters, product, net_amount, doc_statement_id, doc_net_amount, voided_at")
          .eq("organization_id", head)
          .gte("occurred_local", `${seriesFrom}T00:00`)
          .lt("occurred_local", `${addDays(seriesTo, 1)}T00:00`)
          .order("occurred_local")
          .order("id")
          .range(from, to),
      ),
      hasTransactions(supabase, head, sameLastYear(period)),
    ]);
  failed("vehicles", vehiclesRes.error);
  failed("settings", settingsRow.error);
  failed("assignments", assignmentsRes.error);
  failed("series", seriesRes.error);

  const settings = parseAuditSettings(settingsRow.data);
  const vehicleRows = vehiclesRes.data;

  // Эффективный водитель за период — по закреплениям машины (решение 57: доску с
  // отпусками роль «топливо» не прочитает, и пересобранное ожидание было бы ложью).
  const assignmentsByVehicle = new Map<string, { employeeId: string; from: string | null; to: string | null }[]>();
  for (const a of assignmentsRes.data) {
    const list = assignmentsByVehicle.get(a.vehicle_id) ?? [];
    list.push({
      employeeId: a.employee_id,
      // `start_known = false` — закрепление «с начала времён» (чистка 150): даты у строки
      // нет, и считать её начавшейся сегодня нельзя.
      from: a.start_known ? dateIn(a.assigned_at, tz) : null,
      to: a.released_at ? dateIn(a.released_at, tz) : null,
    });
    assignmentsByVehicle.set(a.vehicle_id, list);
  }
  for (const list of assignmentsByVehicle.values()) {
    list.sort((x, y) => (y.from ?? "").localeCompare(x.from ?? ""));
  }
  const days = daysOf(period);
  const driverByVehicle = new Map<string, string | null>();
  for (const v of vehicleRows) {
    const mine = assignmentsByVehicle.get(v.id) ?? [];
    const vehicleDays = days.map((day) => ({
      employeeId: mine.find((a) => (!a.from || a.from <= day) && (!a.to || a.to >= day))?.employeeId ?? null,
    }));
    driverByVehicle.set(v.id, effectiveDriverId(vehicleDays));
  }

  const driverIds = [...new Set([...driverByVehicle.values()].filter((id): id is string => Boolean(id)))];
  const [consumptionCurrent, consumptionCompare, driversRes] = await Promise.all([
    consumptionByVehicle(supabase, scope, head, tz, period, vehicleRows),
    consumptionByVehicle(supabase, scope, head, tz, compare, vehicleRows),
    driverIds.length
      ? routeTypes(scope.db, scope.orgIds, driverIds)
      : Promise.resolve({ data: [] as { id: string; route_type: RouteType | null }[], error: null }),
  ]);
  failed("drivers", driversRes.error);
  const routeByDriver = new Map(
    ((driversRes.data ?? []) as { id: string; route_type: RouteType | null }[]).map((e) => [e.id, e.route_type]),
  );

  const vehicles: AnalyticsVehicle[] = vehicleRows.map((v) => {
    const product = vehicleProduct(v.fuel_type);
    const driverId = driverByVehicle.get(v.id) ?? null;
    const routeType = driverId ? (routeByDriver.get(driverId) ?? null) : null;
    const c = consumptionCurrent.get(v.id);
    return {
      id: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      vehicleType: v.vehicle_type,
      product,
      routeType,
      consumption: c?.consumption ?? null,
      estimated: c?.estimated ?? false,
      odoDoubt: doubtCurrent.has(v.id),
      // Локация — организация МАШИНЫ (решение 46, прогулка п. 8): тот же ключ, что у A11,
      // городское депо с загородным в одну группу не попадает.
      groupKey: groupKeyOf(
        { id: v.id, make: v.make, model: v.model, vehicleType: v.vehicle_type, locationId: v.organization_id, routeType },
        product,
      ),
      locationId: v.organization_id,
      locationName: v.organization_id === here ? null : placeName(scope, v.organization_id, s.company?.name ?? ""),
    };
  });

  // Основной продукт парка: по числу машин, а не по литрам в выписке. Дизельный парк,
  // докупающий AdBlue, иначе получил бы медиану «расход AdBlue» — число верное и
  // бессмысленное.
  const productCounts = new Map<FuelProduct, number>();
  for (const v of vehicles) productCounts.set(v.product, (productCounts.get(v.product) ?? 0) + 1);
  const product = [...productCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "diesel";

  const medianOf = (
    values: Map<string, { consumption: number | null; estimated: boolean }>,
    doubt: Set<string>,
  ): number | null =>
    median(
      vehicles
        .filter((v) => v.product === product && !doubt.has(v.id))
        .map((v) => values.get(v.id)?.consumption)
        .filter((c): c is number => typeof c === "number" && c > 0),
    );

  const totalsCurrent = summarize(txCurrent);
  const totalsCompare = summarize(txCompare);

  // Группы сравнения A11 — тем же ключом, что у правила: блок «почему сравнивать не с чем»
  // обязан считать по той же арифметике, иначе он объяснял бы не то молчание.
  const members: GroupMember[] = vehicles
    .filter((v) => v.groupKey && !v.odoDoubt && typeof v.consumption === "number" && v.consumption > 0)
    .map((v) => ({ vehicleId: v.id, key: v.groupKey as string, consumption: v.consumption as number }));
  const groups = buildGroups(members);
  const withConsumption = vehicles.filter((v) => typeof v.consumption === "number" && v.consumption > 0).length;
  const notComparable = vehicles.filter((v) => {
    if (typeof v.consumption !== "number" || v.consumption <= 0) return false;
    if (!v.groupKey) return true;
    return (groups.get(v.groupKey)?.size ?? 0) < settings.groupMinSize;
  }).length;

  // «Динамика»: деньги по всем продуктам (это один счёт), литры — основного продукта
  // (решение 1: литры дизеля и AdBlue не складываются).
  const byHalf = new Map<string, { net: number; liters: number }>();
  for (const r of seriesRes.data) {
    if (r.voided_at) continue;
    const half = invoicePeriodFor(r.occurred_local.slice(0, 10));
    const acc = byHalf.get(half.from) ?? { net: 0, liters: 0 };
    // Нетто строки — тем же правилом, что KPI периода (lineNet): иначе последняя половина
    // на графике была меньше итога того же периода, закрытого счётом.
    acc.net += Math.round(
      (lineNet({
        net_amount: toNumOrNull(r.net_amount),
        doc_statement_id: r.doc_statement_id,
        doc_net_amount: toNumOrNull(r.doc_net_amount),
      }) ?? 0) * 100,
    );
    if (r.product === product) acc.liters += Math.round(toNum(r.liters) * 100);
    byHalf.set(half.from, acc);
  }

  return {
    product,
    vehicles,
    current: {
      totals: totalsCurrent,
      medianConsumption: medianOf(consumptionCurrent, doubtCurrent),
      hasData: totalsCurrent.count > 0,
    },
    comparison: {
      totals: totalsCompare,
      medianConsumption: medianOf(consumptionCompare, doubtCompare),
      hasData: totalsCompare.count > 0,
    },
    series: series.map((h) => {
      const acc = byHalf.get(h.from);
      return { from: h.from, to: h.to, netAmount: (acc?.net ?? 0) / 100, liters: (acc?.liters ?? 0) / 100 };
    }),
    gaps: {
      vehicles: vehicles.length,
      withConsumption,
      notComparable,
      noRouteType: vehicles.filter((v) => !v.routeType).length,
      groupMinSize: settings.groupMinSize,
      lastYearHasData,
    },
  };
}
