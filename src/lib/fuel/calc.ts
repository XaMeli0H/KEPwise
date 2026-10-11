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
