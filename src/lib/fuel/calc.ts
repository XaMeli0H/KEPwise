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

export type FleetFuelStats = {
  tracked: number; // vehicles with a comparable l/100km this period
  anomalies: number; // vehicles flagged over-consuming
  avgLPer100: number | null; // fleet average l/100km
  worst: { fleetNumber: string; lPer100: number } | null;
  best: { fleetNumber: string; lPer100: number } | null;
};

/** Fleet-wide summary from the latest per-vehicle metrics. Pure, testable. */
export function summarizeFleetFuel(
  rows: { fleetNumber: string; lPer100: number | null; anomaly: boolean }[],
): FleetFuelStats {
  const withMetric = rows.filter(
    (r): r is { fleetNumber: string; lPer100: number; anomaly: boolean } => r.lPer100 != null,
  );
  const tracked = withMetric.length;
  const anomalies = rows.filter((r) => r.anomaly).length;
  const avgLPer100 = tracked
    ? withMetric.reduce((s, r) => s + r.lPer100, 0) / tracked
    : null;
  let worst: FleetFuelStats["worst"] = null;
  let best: FleetFuelStats["best"] = null;
  for (const r of withMetric) {
    if (!worst || r.lPer100 > worst.lPer100) worst = { fleetNumber: r.fleetNumber, lPer100: r.lPer100 };
    if (!best || r.lPer100 < best.lPer100) best = { fleetNumber: r.fleetNumber, lPer100: r.lPer100 };
  }
  return { tracked, anomalies, avgLPer100, worst, best };
}
