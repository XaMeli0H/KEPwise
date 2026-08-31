// src/lib/fuel/units.ts
// Pure mapping from a vehicle's fuel type to the i18n keys for its consumption
// units. Electric vehicles are metered in kWh; combustion engines in litres.
// The underlying math (quantity / km * 100) is identical — only the labels differ.
import type { VehicleFuelType } from "@/types/database";

export type FuelUnitKeys = {
  /** i18n key for the per-fill/per-month amount unit (l / kWh). */
  quantity: string;
  /** i18n key for the consumption-per-100km unit (l/100km / kWh/100km). */
  per100: string;
  /** i18n key for the short unit shown right after a number («121 l», «121 кВт·ч»). */
  unit: string;
};

export function isElectric(fuelType: VehicleFuelType | null | undefined): boolean {
  return fuelType === "electric";
}

export function fuelUnitKeys(
  fuelType: VehicleFuelType | null | undefined,
): FuelUnitKeys {
  return isElectric(fuelType)
    ? { quantity: "fuelKwh", per100: "fuelKwhPer100", unit: "fuelKwh" }
    : { quantity: "fuelLiters", per100: "fuelPer100", unit: "fuelLitersUnit" };
}
