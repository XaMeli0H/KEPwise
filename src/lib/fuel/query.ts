// src/lib/fuel/query.ts
// Server-side reads + aggregation for the fuel module. Imported by server
// components. RLS scopes rows to the caller's organization.
import { createClient } from "@/lib/supabase/server";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import type { VehicleFuelType } from "@/types/database";
import {
  kmDriven,
  litersPer100,
  consumptionTrend,
  theoreticalLiters,
  isOverConsumption,
  type TrendDirection,
} from "./calc";

export type FuelMonthRow = {
  id: string;
  periodMonth: string; // YYYY-MM-01
  odometer: number | null; // null — импорт без км (метрики не считаются)
  liters: number;
  comment: string;
  km: number | null;
  lPer100: number | null;
  trend: { deltaPct: number; direction: TrendDirection } | null;
  anomaly: boolean;
  isBaseline: boolean; // first month for the vehicle — no metrics yet
  // Author of THIS entry. Each row maps 1:1 to a single fuel_entries row (entries are
  // not aggregated by month here), so the author is unambiguous. Resolved to a name
  // by the consumer (getVehicleFuelHistory) — empty string when unknown.
  recordedBy: string | null;
  authorName: string;
};

export type VehicleFuel = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  make: string;
  model: string;
  fuelType: VehicleFuelType;
  consumption: number | null;
  latest: FuelMonthRow | null;
};

type VehicleRow = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  fuel_type: VehicleFuelType;
  current_odometer: number;
  avg_fuel_consumption: number | null;
};

type EntryRow = {
  id: string;
  vehicle_id: string;
  period_month: string;
  odometer: number | null;
  liters: number;
  comment: string;
  recorded_by: string | null;
};

// Compute per-month rows for one vehicle from entries sorted ascending by month.
// First month is a baseline (no km/consumption); metrics start from the 2nd month.
export function computeRows(
  vehicle: { avg_fuel_consumption: number | null },
  entries: EntryRow[],
): FuelMonthRow[] {
  const rows: FuelMonthRow[] = [];
  let prevOdo: number | null = null;
  let prevL: number | null = null;

  for (const e of entries) {
    // Месяц без одометра (импорт): км/расход не считаем, база сбрасывается —
    // после «дыры» следующий месяц снова baseline, чтобы не занижать л/100км.
    const km = e.odometer != null ? kmDriven(e.odometer, prevOdo) : null;
    const lPer100 = litersPer100(e.liters, km);
    const trend = consumptionTrend(lPer100, prevL);
    const theo = theoreticalLiters(km, vehicle.avg_fuel_consumption);
    rows.push({
      id: e.id,
      periodMonth: e.period_month,
      odometer: e.odometer,
      liters: Number(e.liters),
      comment: e.comment,
      km,
      lPer100,
      trend,
      anomaly: isOverConsumption(Number(e.liters), theo),
      isBaseline: prevOdo === null,
      recordedBy: e.recorded_by,
      authorName: "", // filled in by getVehicleFuelHistory after name resolution
    });
    prevOdo = e.odometer;
    if (lPer100 != null) prevL = lPer100;
  }
  return rows;
}

async function loadOrg(orgId: string, sinceIso?: string, db?: ReportDb) {
  const supabase = db ?? (await createClient());
  const [{ data: vehicles }, { data: entries }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model, fuel_type, current_odometer, avg_fuel_consumption")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number"),
    // Окно (см. src/lib/fuel/window.ts): только движку напоминаний, который
    // считается на каждой загрузке страницы. Без границы запрос рос с историей
    // (облако 12.09: 35 мс и первое место среди запросов приложения).
    // `sinceIso ?? "0001-01-01"` — одна цепочка до `.range`, чтобы сторож
    // unbounded-select видел границу.
    readAll((from, to) =>
      supabase
        .from("fuel_entries")
        .select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by")
        .eq("organization_id", orgId)
        .gte("period_month", sinceIso ?? "0001-01-01")
        .order("period_month", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  return {
    // Номера теперь числовые (миграция 063) — сортируем численно, не по алфавиту.
    vehicles: ((vehicles ?? []) as VehicleRow[]).sort((a, b) =>
      compareFleetNumbers(a.fleet_number, b.fleet_number),
    ),
    entries: (entries ?? []) as EntryRow[],
  };
}

function groupByVehicle(entries: EntryRow[]): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>();
  for (const e of entries) {
    const list = map.get(e.vehicle_id) ?? [];
    list.push(e);
    map.set(e.vehicle_id, list);
  }
  return map;
}

/** One row per active vehicle with its latest month's metrics — for the list page. */
/**
 * Одна строка на активную машину с метриками последнего месяца.
 * `sinceIso` — окно истории (движок напоминаний); без него — вся история
 * (страница топлива, карты, ассистент), чтобы «есть ли данные по машине»
 * везде отвечалось одинаково. Первый месяц окна — baseline без метрик, как и
 * первый месяц истории.
 */
export async function getFuelOverview(orgId: string, opts?: { sinceIso?: string }): Promise<VehicleFuel[]> {
  const { vehicles, entries } = await loadOrg(orgId, opts?.sinceIso);
  const byVehicle = groupByVehicle(entries);
  return vehicles.map((v) => {
    const rows = computeRows(v, byVehicle.get(v.id) ?? []);
    return {
      vehicleId: v.id,
      fleetNumber: v.fleet_number,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      fuelType: v.fuel_type ?? "diesel",
      consumption: v.avg_fuel_consumption,
      latest: rows.length ? rows[rows.length - 1] : null,
    };
  });
}

/**
 * Помесячные показатели по каждой машине: vehicleId → «YYYY-MM» → строка месяца.
 * Нужно там, где месяц выбирает пользователь (например, реестр топливных карт),
 * а не только последний с данными. Плюс список месяцев, где вообще есть записи.
 */
export async function getFuelMonthsByVehicle(
  orgId: string,
): Promise<{ byVehicle: Map<string, Map<string, FuelMonthRow>>; months: string[] }> {
  const { vehicles, entries } = await loadOrg(orgId);
  const grouped = groupByVehicle(entries);
  const byVehicle = new Map<string, Map<string, FuelMonthRow>>();
  const months = new Set<string>();
  for (const v of vehicles) {
    const perMonth = new Map<string, FuelMonthRow>();
    for (const r of computeRows(v, grouped.get(v.id) ?? [])) {
      const ym = r.periodMonth.slice(0, 7);
      perMonth.set(ym, r);
      months.add(ym);
    }
    byVehicle.set(v.id, perMonth);
  }
  return { byVehicle, months: [...months].sort().reverse() };
}

/** Flat per-month rows across all vehicles — for the CSV export. */
export async function getFuelReport(orgId: string, db?: ReportDb) {
  const { vehicles, entries } = await loadOrg(orgId, undefined, db);
  const byVehicle = groupByVehicle(entries);
  const out: (FuelMonthRow & {
    fleetNumber: string;
    plateNumber: string;
    fuelType: VehicleFuelType;
  })[] = [];
  for (const v of vehicles) {
    for (const r of computeRows(v, byVehicle.get(v.id) ?? [])) {
      out.push({
        ...r,
        fleetNumber: v.fleet_number,
        plateNumber: v.plate_number,
        fuelType: v.fuel_type ?? "diesel",
      });
    }
  }
  return out;
}

/** Full monthly history (newest first) for one vehicle — for the detail page. */
export async function getVehicleFuelHistory(orgId: string, vehicleId: string) {
  const { vehicles, entries } = await loadOrg(orgId);
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null;
  if (!vehicle) return null;
  const rows = computeRows(
    vehicle,
    entries.filter((e) => e.vehicle_id === vehicleId),
  );
  // Resolve author names (each row maps 1:1 to a single entry, so this is unambiguous).
  const supabase = await createClient();
  const authors = await authorNames(supabase, rows.map((r) => r.recordedBy));
  for (const r of rows) r.authorName = authors.get(r.recordedBy ?? "") ?? "";
  return {
    vehicle,
    previousOdometer:
      (rows.length ? rows[rows.length - 1].odometer : null) ?? vehicle.current_odometer,
    rows: rows.reverse(), // newest first for display
  };
}
