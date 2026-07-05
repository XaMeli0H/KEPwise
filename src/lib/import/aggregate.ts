// Чистая агрегация топлива для импорта: строки-кандидаты (в т.ч. отдельные
// заправки, сведённые моделью к месяцам) → одна запись на машину и месяц.
// Без I/O — тестируется изолированно.

import type { FuelCandidate } from "./schema";

export interface FuelMonthAggregate {
  vehicleId: string;
  periodMonth: string; // YYYY-MM-01
  liters: number;
  odometer: number | null; // максимум за месяц; null, если в файле нет км
}

export function aggregateFuelMonths(
  rows: FuelCandidate[],
  resolveVehicle: (ref: string) => string | undefined,
): { months: FuelMonthAggregate[]; unmatched: string[] } {
  const byKey = new Map<string, FuelMonthAggregate>();
  const unmatched: string[] = [];

  for (const r of rows) {
    if (!r.vehicle_ref || !r.period_month || r.liters == null || r.liters <= 0) {
      continue;
    }
    const vehicleId = resolveVehicle(r.vehicle_ref);
    if (!vehicleId) {
      unmatched.push(r.vehicle_ref);
      continue;
    }
    const periodMonth = `${r.period_month.slice(0, 7)}-01`;
    const key = `${vehicleId}:${periodMonth}`;
    const acc = byKey.get(key) ?? {
      vehicleId,
      periodMonth,
      liters: 0,
      odometer: null,
    };
    acc.liters = Math.round((acc.liters + r.liters) * 100) / 100;
    if (r.odometer != null && (acc.odometer == null || r.odometer > acc.odometer)) {
      acc.odometer = r.odometer;
    }
    byKey.set(key, acc);
  }

  return { months: [...byKey.values()], unmatched: [...new Set(unmatched)] };
}
