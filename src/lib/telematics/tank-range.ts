// Границы объёма бака — отдельным модулем без сети: их читает и форма машины
// (клиент), и server action, и сверка с KEPgeo (kepgeo-tank.ts).

import type { VehicleClass } from "@/types/database";

/**
 * Границы против опечаток (решение владельца 12.10). Нижняя отсекает потерянный
 * ноль — «7» вместо «70»; баков меньше двадцати литров у фургонов и грузовиков
 * не бывает. Верхняя — лишний ноль: у фургона и легковой больше двухсот литров
 * не бывает, у тягача два бака дают до полутора тысяч. KEPgeo держит 20–2000
 * (Telematic `manage.py`), наши границы — внутри его.
 */
export const TANK_MIN_LITERS = 20;
export const TANK_MAX_LIGHT_LITERS = 200;
export const TANK_MAX_HEAVY_LITERS = 2000;

/** Отказ формы: ключ словаря называет диапазон словами. */
export type TankRefusal = "tankRangeLight" | "tankRangeHeavy";

/** Потолок по классу: N1 и M1 — лёгкие, всё остальное может быть грузовиком. */
export function tankMax(vehicleClass: VehicleClass | string | null | undefined): number {
  return vehicleClass === "N1" || vehicleClass === "M1" ? TANK_MAX_LIGHT_LITERS : TANK_MAX_HEAVY_LITERS;
}

/** Годится ли объём для машины этого класса. Пусто — годится: объём можно не знать. */
export function tankRefusal(
  value: number | null | undefined,
  vehicleClass: VehicleClass | string | null | undefined,
): TankRefusal | null {
  if (value == null) return null;
  const max = tankMax(vehicleClass);
  const ok = Number.isInteger(value) && value >= TANK_MIN_LITERS && value <= max;
  if (ok) return null;
  return max === TANK_MAX_LIGHT_LITERS ? "tankRangeLight" : "tankRangeHeavy";
}

/**
 * Объём, который KEPgeo примет. Старое значение из импорта вне его границ не
 * шлём вовсе: он отклонял бы его каждую ночь, и так без конца.
 */
export function sendableTank(value: number | null | undefined): number | null {
  if (value == null || !Number.isInteger(value)) return null;
  return value >= TANK_MIN_LITERS && value <= TANK_MAX_HEAVY_LITERS ? value : null;
}
