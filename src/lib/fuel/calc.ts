// Pure fuel-consumption math. No I/O — testable in isolation.
// All functions return null when the inputs can't yield a meaningful value
// (e.g. no previous reading, zero distance), so the UI can show "—".
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/fuel-audit/audit-settings";

/**
 * Годное показание одометра. Ноль (и отрицательное — схема их больше не принимает,
 * 169, но строки, записанные ДО неё, в журнале останутся навсегда: их только
 * аннулировали) — это НЕ измерение, а пустое поле, доехавшее до базы.
 *
 * Разница между «нет точки» и «точка 0 км» для человека огромна: в первом случае
 * экран честно говорит «показания за месяц нет», во втором — считает интервал от
 * нуля и показывает 143 644 км за месяц с расходом 0,1 л/100 км. Поэтому непригодное
 * показание везде значит ОТСУТСТВИЕ точки, а не ноль километров.
 */
export function isUsableReading(odometer: number | null | undefined): odometer is number {
  return typeof odometer === "number" && Number.isFinite(odometer) && odometer > 0;
}

/** Kilometres driven since the previous reading. null if no base or non-positive. */
export function kmDriven(
  currentOdo: number,
  previousOdo: number | null,
): number | null {
  // Ноль по любую сторону — пустое поле, а не точка отсчёта: иначе исторический
  // «0 км» дал бы интервал во весь пробег машины (или отрицательный).
  if (!isUsableReading(previousOdo) || !isUsableReading(currentOdo)) return null;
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

/**
 * True if actual litres exceed theory by more than the threshold % (ТЗ rule).
 *
 * Порог — параметр, а не константа: он один на модуль (решение 32 спека). Умолчание
 * взято из умолчаний аудита, чтобы «своих 10 %» в коде не осталось нигде: два порога
 * на двух экранах одного модуля — это реестр страховок и карточка машины, разошедшиеся
 * на одних данных (урок 14.09). Настоящее значение организации читает вызывающий
 * (`norm_tolerance_percent` из `fuel_audit_settings`) и передаёт сюда.
 */
export function isOverConsumption(
  actualLiters: number,
  theoretical: number | null,
  thresholdPct = DEFAULT_AUDIT_SETTINGS.normTolerancePercent,
): boolean {
  if (theoretical == null || theoretical <= 0) return false;
  return actualLiters > theoretical * (1 + thresholdPct / 100);
}

/**
 * Почему километров за месяц нет. Пробег месячного экрана считается ТОЛЬКО по журналу
 * `vehicle_odometer_entries` (решение 32: один модуль не судит одно и то же дважды), и
 * когда журнал молчит, экран обязан сказать об этом, а не подставить число из другого
 * места — иначе «Учёт по машинам» и аудит дают разный расход одной машине за один месяц.
 *
 *  • `no_point` — за месяц нет ни одной живой точки: пробег на конец месяца неизвестен;
 *  • `no_base` — точка за месяц есть, а за предыдущий нет: вычитать не из чего;
 *  • `not_growing` — точки есть, но показание не выросло (опечатка или простой).
 */
export type MileageGap = "no_point" | "no_base" | "not_growing";

/** Подпись причины — одна на все экраны, чтобы объяснение было везде одинаковым. */
export const MILEAGE_GAP_KEY: Record<MileageGap, string> = {
  no_point: "fuelOdoNoPoint",
  no_base: "fuelOdoNoBase",
  // Тот же текст, что у чипа обхода одометра: человек видел его там, где вводил.
  not_growing: "odoCheckNotGrowing",
};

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

/**
 * Сводка парка раздельно по роду энергии (ночной аудит 27.09). Литры на сотню и кВт·ч на
 * сотню — разные величины: их среднее ничего не значит, а «худшей» по сырому числу
 * почти всегда выходила электромашина (22 кВт·ч против 11 л) — и подписывалась литрами.
 * Аномалии считаются в обеих группах (перерасход к своей норме — сравнимый смысл).
 */
export function summarizeFleetFuelByEnergy(
  rows: (FuelStatRow & { electric: boolean })[],
): { liquid: FleetFuelStats; electric: FleetFuelStats } {
  return {
    liquid: summarizeFleetFuel(rows.filter((r) => !r.electric)),
    electric: summarizeFleetFuel(rows.filter((r) => r.electric)),
  };
}
