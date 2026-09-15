// Расход по итогам месяцев — одно правило для плитки сводки и раздела «Топливо».
// Литры месяца расходуются на путь от предыдущего итога с пробегом. Месяц без
// пробега не теряет литры: они копятся до следующего месяца с пробегом, чей путь
// покрывает оба. Хвост без закрывающего пробега не считается ни в литрах, ни в км.
import { eventInPeriod, type ReportPeriod } from "@/lib/reports/period";
import type { FuelRow } from "./data";

export type FuelConsumption = { km: number; liters: number; per100: number | null };

export function fuelConsumption(fuel: FuelRow[], fuelBefore: FuelRow | null, period: ReportPeriod): FuelConsumption {
  const rows = new Map<string, FuelRow>();
  if (fuelBefore) rows.set(fuelBefore.period_month, fuelBefore);
  for (const r of fuel) rows.set(r.period_month, r);
  let prevOdo: number | null = null;
  let pending = 0;
  let km = 0;
  let liters = 0;
  for (const r of [...rows.values()].sort((a, b) => a.period_month.localeCompare(b.period_month))) {
    if (r.odometer === null) {
      // Литры без пробега копятся только после первой опорной точки: до неё пути нет.
      if (prevOdo !== null) pending += r.liters;
      continue;
    }
    if (prevOdo !== null && r.odometer > prevOdo && eventInPeriod(r.period_month, period)) {
      km += r.odometer - prevOdo;
      liters += pending + r.liters;
    }
    pending = 0;
    prevOdo = r.odometer;
  }
  return { km, liters, per100: km > 0 ? (liters * 100) / km : null };
}
