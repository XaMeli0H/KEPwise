// Pure Marktzugang helpers. No I/O.
import type { VehicleClass } from "@/types/database";

/** Немецкие Fahrzeugklassen ≤3,5 т: N1 и M1. (N2/N3 — свыше 3,5 т.) */
export function isUnderThreshold(vehicleClass: VehicleClass): boolean {
  return vehicleClass === "N1" || vehicleClass === "M1";
}

/** An Ausweis is valid if it has no expiry (e.g. GLS) or expires today or later. */
export function ausweisValid(expiresOn: string | null, today: string): boolean {
  if (expiresOn === null) return true;
  return expiresOn >= today;
}
