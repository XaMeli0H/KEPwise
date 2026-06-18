// Pure fuel-consumption math. No I/O — testable in isolation.
// All functions return null when the inputs can't yield a meaningful value
// (e.g. no previous reading, zero distance), so the UI can show "—".

/** Kilometres driven since the previous reading. null if no base or non-positive. */
export function kmDriven(
  currentOdo: number,
  previousOdo: number | null,
): number | null {
  if (previousOdo == null) return null;
  const km = currentOdo - previousOdo;
  return km > 0 ? km : null;
}

/** Actual consumption in litres per 100 km. null if distance is unknown/zero. */
export function litersPer100(liters: number, km: number | null): number | null {
  if (km == null || km <= 0) return null;
  return (liters / km) * 100;
}

export type TrendDirection = "up" | "down" | "flat";

/** Month-over-month change in l/100km. up = consumes more (🔴), down = less (🟢). */
export function consumptionTrend(
  current: number | null,
  previous: number | null,
): { deltaPct: number; direction: TrendDirection } | null {
  if (current == null || previous == null || previous === 0) return null;
  const deltaPct = ((current - previous) / previous) * 100;
  const direction: TrendDirection =
    current > previous ? "up" : current < previous ? "down" : "flat";
  return { deltaPct, direction };
}

/** Theoretical litres for the distance at the vehicle's rated consumption. */
export function theoreticalLiters(
  km: number | null,
  consumption: number | null,
): number | null {
  if (km == null || km <= 0 || consumption == null || consumption <= 0) return null;
  return (km / 100) * consumption;
}

/** True if actual litres exceed theory by more than the threshold % (ТЗ rule). */
export function isOverConsumption(
  actualLiters: number,
  theoretical: number | null,
  thresholdPct = 10,
): boolean {
  if (theoretical == null || theoretical <= 0) return false;
  return actualLiters > theoretical * (1 + thresholdPct / 100);
}
