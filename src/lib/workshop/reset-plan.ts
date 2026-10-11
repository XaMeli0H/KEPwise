// Пункты регламента в форме завершения ремонта и решение об откате — ЧИСТАЯ логика.
import type { ServicePlanItem, ServicePointSnapshot, VehicleServicePoint } from "@/types/database";
import { dueFor, itemAppliesTo, type DueInfo, type VehicleLite } from "./service-plan";

const RANK = { red: 0, yellow: 1, green: 2 } as const;

function urgency(due: DueInfo): number {
  // Только посчитанный срок бывает срочным; «не задано»/«пропущено»/«впереди» — внизу.
  return due.state === "due" ? RANK[due.severity] : 3;
}

/**
 * Применимые к машине пункты с остатком. Просроченные и близкие — сверху,
 * внутри группы по оставшимся километрам. Архивные не попадают (itemAppliesTo).
 */
export function resetChoices(
  items: ServicePlanItem[],
  points: VehicleServicePoint[],
  vehicle: VehicleLite,
  today: string,
): { item: ServicePlanItem; due: DueInfo }[] {
  const byItem = new Map(points.filter((p) => p.vehicle_id === vehicle.id).map((p) => [p.item_id, p]));
  return items
    .filter((item) => itemAppliesTo(item, vehicle))
    .map((item) => ({ item, due: dueFor(item, byItem.get(item.id), vehicle.current_odometer, today) }))
    .sort((a, b) => {
      const byUrgency = urgency(a.due) - urgency(b.due);
      if (byUrgency !== 0) return byUrgency;
      const ka = a.due.kmLeft ?? Number.POSITIVE_INFINITY;
      const kb = b.due.kmLeft ?? Number.POSITIVE_INFINITY;
      if (ka !== kb) return ka - kb;
      return a.item.title.localeCompare(b.item.title);
    });
}

/**
 * Откатывать ли точку к снимку. Только если её с тех пор не сдвинул другой
 * ремонт или ручная правка (`set_by_repair_id` всё ещё этот ремонт) — зеркало
 * правила базы (спек 4.4).
 */
export function revertDecision(
  reset: { repair_id: string; point_before: ServicePointSnapshot },
  point: VehicleServicePoint | null,
): { revert: true } | { revert: false; why: "moved_by_other" | "point_missing" } {
  if (!point) return { revert: false, why: "point_missing" };
  if (point.set_by_repair_id !== reset.repair_id) return { revert: false, why: "moved_by_other" };
  return { revert: true };
}
