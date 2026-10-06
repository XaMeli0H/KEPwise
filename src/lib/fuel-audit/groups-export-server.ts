// src/lib/fuel-audit/groups-export-server.ts — выборки для выгрузки «Расход по группам».
//
// Отдельно от `analytics-query.ts` по одной причине: тот читает сессией пользователя, а
// выгрузка — клиентом `beginReportExport` (право «Отчёты» без права модуля даёт сервисный
// ключ). Поэтому здесь клиенты приходят параметрами, а фильтр организации стоит в каждом
// запросе: при сервисном ключе это единственная граница.
//
// С 230 топливо одно на фирму: заправки, находки и настройки читаются клиентом выгрузки под
// головой (`fuelHeadOf`), а машины, одометр, закрепления и водители — служебным клиентом
// `scope` по локациям, которые открыл гард выгрузки (`fuelExportScope`): всей компании при
// праве «Топливо», своих локаций — при одном праве «Отчёты». Группа сравнения режется
// локацией машины — тот же ключ, что у правила A11 и экрана.
//
// Сами числа считают ТЕ ЖЕ чистые функции, что у экрана и у правила A11 (`consumption.ts`,
// `groups.ts`): файл и экран не имеют права разойтись в медиане.
//
// Растущие таблицы (заправки, точки одометра) — только `readAll` с `.order()`/`.range()`.
import { readAll } from "@/lib/supabase/paged";
import { dateIn } from "@/lib/i18n/datetime";
import type { ReportDb } from "@/lib/reports/export-db-server";
import type { PersonRow } from "@/lib/reports/people";
import { parseAuditSettings } from "./audit-settings";
import { buildIntervals, consumptionForPeriod, type FuelRow, type OdoPoint } from "./consumption";
import { buildGroups, effectiveDriverId, groupKeyOf, type GroupMember } from "./groups";
import { boundWithin, type GroupExportStat, type GroupExportVehicle } from "./groups-export-rows";
import { localToUtcIso } from "./normalize";
import { addDays, type Period } from "./period";
import { fuelHeadOf } from "./fuel-org-server";
import type { FuelExportScope } from "./export-scope-server";
import { toNum } from "./recompute-diff";
import type { FuelProduct, VehicleFuelType, VehicleType } from "@/types/database";

/** Запас окна вокруг периода — как у пересчёта находок: обход одометра месячный. */
const WINDOW_MARGIN_DAYS = 62;

const VEHICLE_TYPE_KEY: Record<VehicleType, string> = {
  van: "typeVan",
  truck_small: "typeTruckSmall",
  truck_large: "typeTruckLarge",
  // Ключа «typeOther» в словаре нет — форма машины подписывает этот вариант «optionOther».
  other: "optionOther",
};

const ROUTE_KEY: Record<string, string> = {
  via_depot: "empRouteViaDepot",
  direct_home: "empRouteDirectHome",
};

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

/** Машина выгрузки без имени водителя: имя подставляет маршрут по галочке (решение 47). */
export type GroupsExportVehicle = Omit<GroupExportVehicle, "driver"> & { driverId: string | null };

export type GroupsExportData = {
  vehicles: GroupsExportVehicle[];
  stats: Map<string, GroupExportStat>;
  people: PersonRow[];
  /** Порог «группа набралась» из настроек аудита фирмы — им подписан пустой результат. */
  groupMinSize: number;
};

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-groups export ${what}: ${error.message}`);
}

/** Продукт машины по её типу топлива: у каждого продукта свой расход и своя медиана. */
function vehicleProduct(fuelType: VehicleFuelType): FuelProduct {
  return fuelType === "electric" ? "electric" : fuelType === "petrol" ? "petrol" : "diesel";
}

function daysOf(period: Period): string[] {
  const days: string[] = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) days.push(day);
  return days;
}

export async function loadGroupsExport(
  db: ReportDb,
  orgId: string,
  tz: string,
  period: Period,
  scope: FuelExportScope,
): Promise<GroupsExportData> {
  // Данные топлива — под головой компании, из какой локации ни выгружай (230).
  const head = await fuelHeadOf(orgId);
  const fromAt = localToUtcIso(`${addDays(period.from, -WINDOW_MARGIN_DAYS)}T00:00`, tz);
  const toAt = localToUtcIso(`${addDays(period.to, 1 + WINDOW_MARGIN_DAYS)}T00:00`, tz);
  const periodFromAt = localToUtcIso(`${period.from}T00:00`, tz);
  const periodToAt = localToUtcIso(`${addDays(period.to, 1)}T00:00`, tz);

  // Волной, а не ступенями: запросы друг от друга не зависят.
  const [vehiclesRes, pointsRes, txRes, assignmentsRes, settingsRow, doubtRes] = await Promise.all([
    readAll<VehicleRow>((from, to) =>
      scope.db
        .from("vehicles")
        .select("id, organization_id, fleet_number, plate_number, make, model, vehicle_type, fuel_type")
        .in("organization_id", scope.orgIds)
        // Архивная машина — история, а не парк: её расход сдвинул бы медиану группы,
        // в которой её больше нет.
        .eq("is_archived", false)
        .order("fleet_number")
        .order("id")
        .range(from, to),
    ),
    readAll<OdoRow>((from, to) =>
      scope.db
        .from("vehicle_odometer_entries")
        .select("vehicle_id, odometer, recorded_at, source")
        // Аннулированная точка расход не видит (решение 12): опечатка «999 999 км»
        // иначе осталась бы в медиане всей группы.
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
      db
        .from("fuel_transactions")
        .select("vehicle_id, liters, product, occurred_at")
        .eq("organization_id", head)
        .is("voided_at", null)
        .gte("occurred_at", fromAt)
        .lt("occurred_at", toAt)
        .order("occurred_at")
        .order("id")
        .range(from, to),
    ),
    readAll<AssignmentRow>((from, to) =>
      scope.db
        .from("vehicle_assignments")
        .select("employee_id, vehicle_id, assigned_at, released_at, start_known")
        .in("organization_id", scope.orgIds)
        .order("id")
        .range(from, to),
    ),
    // Строки настроек может не быть вовсе (решение 20) — тогда пороги умолчания кода.
    db.from("fuel_audit_settings").select("*").eq("organization_id", head).maybeSingle(),
    readAll<{ vehicle_id: string | null }>((from, to) =>
      db
        .from("fuel_audit_findings")
        .select("vehicle_id")
        .eq("organization_id", head)
        .eq("rule", "P")
        .eq("resolved_gone", false)
        .lte("period_from", period.to)
        .gte("period_to", period.from)
        .order("id")
        .range(from, to),
    ),
  ]);
  failed("vehicles", vehiclesRes.error);
  failed("odometer", pointsRes.error);
  failed("transactions", txRes.error);
  failed("assignments", assignmentsRes.error);
  failed("settings", settingsRow.error);
  failed("odometer findings", doubtRes.error);

  const settings = parseAuditSettings(settingsRow.data);
  const doubt = new Set(doubtRes.data.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)));

  const pointsByVehicle = new Map<string, OdoPoint[]>();
  for (const p of pointsRes.data) {
    const list = pointsByVehicle.get(p.vehicle_id) ?? [];
    list.push({ recordedAt: p.recorded_at, odometer: toNum(p.odometer), source: p.source });
    pointsByVehicle.set(p.vehicle_id, list);
  }
  const rowsByVehicle = new Map<string, FuelRow[]>();
  for (const r of txRes.data) {
    if (!r.vehicle_id) continue;
    const list = rowsByVehicle.get(r.vehicle_id) ?? [];
    list.push({ occurredAt: r.occurred_at, liters: toNum(r.liters), product: r.product });
    rowsByVehicle.set(r.vehicle_id, list);
  }

  // Эффективный водитель периода — по закреплениям машины (решение 57): доску с
  // отпусками роль «топливо» не прочитает, и пересобранное здесь ожидание было бы ложью.
  const assignmentsByVehicle = new Map<string, { employeeId: string; from: string | null; to: string | null }[]>();
  for (const a of assignmentsRes.data) {
    const list = assignmentsByVehicle.get(a.vehicle_id) ?? [];
    list.push({
      employeeId: a.employee_id,
      // `start_known = false` — закрепление «с начала времён»: даты у строки нет.
      from: a.start_known ? dateIn(a.assigned_at, tz) : null,
      to: a.released_at ? dateIn(a.released_at, tz) : null,
    });
    assignmentsByVehicle.set(a.vehicle_id, list);
  }
  const days = daysOf(period);
  const driverByVehicle = new Map<string, string | null>();
  for (const v of vehiclesRes.data) {
    const mine = assignmentsByVehicle.get(v.id) ?? [];
    driverByVehicle.set(
      v.id,
      effectiveDriverId(
        days.map((day) => ({
          employeeId: mine.find((a) => (!a.from || a.from <= day) && (!a.to || a.to >= day))?.employeeId ?? null,
        })),
      ),
    );
  }

  const driverIds = [...new Set([...driverByVehicle.values()].filter((id): id is string => Boolean(id)))];
  // Водители — по тем же локациям, что машины: водитель депо стоит в его же списке.
  const drivers: (PersonRow & { route_type: string | null })[] = [];
  for (let i = 0; i < driverIds.length; i += 150) {
    const driversRes = await scope.db
      .from("employees")
      .select("id, full_name, archive_reason, route_type")
      .in("organization_id", scope.orgIds)
      .in("id", driverIds.slice(i, i + 150));
    failed("drivers", driversRes.error);
    drivers.push(...((driversRes.data ?? []) as (PersonRow & { route_type: string | null })[]));
  }
  const routeByDriver = new Map(drivers.map((e) => [e.id, e.route_type]));

  const vehicles: GroupsExportVehicle[] = vehiclesRes.data.map((v) => {
    const product = vehicleProduct(v.fuel_type);
    const driverId = driverByVehicle.get(v.id) ?? null;
    const routeType = driverId ? (routeByDriver.get(driverId) ?? null) : null;
    const points = pointsByVehicle.get(v.id) ?? [];
    // Одна точка расхода не даёт: интервал считается между двумя (consumption.ts).
    const consumption =
      points.length < 2
        ? null
        : consumptionForPeriod(buildIntervals(points, rowsByVehicle.get(v.id) ?? []), product, periodFromAt, periodToAt);
    return {
      id: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      vehicleTypeKey: VEHICLE_TYPE_KEY[v.vehicle_type] ?? "optionOther",
      routeKey: (routeType && ROUTE_KEY[routeType]) || "empRouteNotSet",
      product,
      consumption: consumption?.consumption ?? null,
      estimated: consumption?.estimated ?? false,
      odoDoubt: doubt.has(v.id),
      // Локация — организация МАШИНЫ (решение 46, прогулка п. 8): тот же ключ, что у A11.
      groupKey: groupKeyOf(
        { id: v.id, make: v.make, model: v.model, vehicleType: v.vehicle_type, locationId: v.organization_id, routeType },
        product,
      ),
      driverId,
    };
  });

  // Медиана и граница — только по машинам с расходом и без сомнений в одометре (§ 5.5).
  const members: GroupMember[] = vehicles
    .filter((v) => v.groupKey && !v.odoDoubt && typeof v.consumption === "number" && v.consumption > 0)
    .map((v) => ({ vehicleId: v.id, key: v.groupKey as string, consumption: v.consumption as number }));
  const stats = new Map<string, GroupExportStat>();
  for (const [key, stat] of buildGroups(members)) {
    // Порог «группа набралась» применяется ЗДЕСЬ, где настройка и лежит: листы
    // получают границу, уже согласованную с правилом A11 (группа меньше порога —
    // границы нет), и колонка «выше границы» не обгоняет аудит.
    stats.set(key, { size: stat.size, median: stat.median, bound: boundWithin(stat, settings.groupMinSize) });
  }

  return { vehicles, stats, people: drivers, groupMinSize: settings.groupMinSize };
}
