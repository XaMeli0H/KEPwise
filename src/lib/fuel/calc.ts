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

type FuelStatRow = {
  vehicleId: string;
  fleetNumber: string;
  plateNumber: string;
  lPer100: number | null;
  anomaly: boolean;
};
type FuelExtreme = { vehicleId: string; fleetNumber: string; plateNumber: string; lPer100: number };

export type FleetFuelStats = {
  tracked: number; // vehicles with a comparable l/100km this period
  anomalies: number; // vehicles flagged over-consuming
  avgLPer100: number | null; // fleet average l/100km
  worst: FuelExtreme | null;
  best: FuelExtreme | null;
};

/** Fleet-wide summary from the latest per-vehicle metrics. Pure, testable. */
export function summarizeFleetFuel(rows: FuelStatRow[]): FleetFuelStats {
  const withMetric = rows.filter(
    (r): r is FuelStatRow & { lPer100: number } => r.lPer100 != null,
  );
  const tracked = withMetric.length;
  const anomalies = rows.filter((r) => r.anomaly).length;
  const avgLPer100 = tracked
    ? withMetric.reduce((s, r) => s + r.lPer100, 0) / tracked
    : null;
  let worst: FuelExtreme | null = null;
  let best: FuelExtreme | null = null;
  for (const r of withMetric) {
    const item = {
      vehicleId: r.vehicleId,
      fleetNumber: r.fleetNumber,
      plateNumber: r.plateNumber,
      lPer100: r.lPer100,
    };
    if (!worst || r.lPer100 > worst.lPer100) worst = item;
    if (!best || r.lPer100 < best.lPer100) best = item;
  }
  return { tracked, anomalies, avgLPer100, worst, best };
}
