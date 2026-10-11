// Расход по месяцам топлива — одно правило для плитки сводки и раздела «Топливо».
// Километры и расход месяца уже посчитаны по точкам одометра (monthlyFuelByVehicle);
// здесь только сумма по месяцам периода. В расход идут месяцы с пробегом: литры месяца
// без пробега в километры не превращаются и в средний расход не попадают.
import { eventInPeriod, type ReportPeriod } from "@/lib/reports/period";
import type { FuelRow } from "./data";

export type FuelConsumption = { km: number; liters: number; per100: number | null };

export function fuelConsumption(fuel: FuelRow[], period: ReportPeriod): FuelConsumption {
  let km = 0;
  let liters = 0;
  for (const r of fuel) {
    if (r.km === null || r.km <= 0 || !eventInPeriod(r.period_month, period)) continue;
    km += r.km;
    liters += r.liters;
  }
  return { km, liters, per100: km > 0 ? (liters * 100) / km : null };
}
