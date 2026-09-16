// src/lib/cards/units.ts — единицы и применимость цифр у топливной карты.
//
// У карты свой тип топлива (12.09): дизель, бензин, электро, AdBlue. Электро
// считается в кВт·ч — колонка monthly_limit_liters та же, единица другая.
// Факт расхода берётся с машины держателя, поэтому цифры на карте имеют
// смысл только когда топливо карты и машины одного рода: дизельная карта у
// электромобиля или AdBlue вообще — полосу лимита и норму не рисуем, иначе
// «180 из 20 л · превышен» каждый месяц у карты AdBlue (прогулка 12.09).
import { fuelUnitKeys, type FuelUnitKeys } from "@/lib/fuel/units";
import type { FuelCardFuelType, FuelProduct, VehicleFuelType } from "@/types/database";

export const CARD_FUEL_TYPES: FuelCardFuelType[] = ["diesel", "petrol", "electric", "adblue"];

export const CARD_FUEL_KEY: Record<FuelCardFuelType, string> = {
  diesel: "fuelDiesel",
  petrol: "fuelPetrol",
  electric: "fuelElectric",
  adblue: "fuelAdblue",
};

/** Ключи единиц по типу карты: электро — кВт·ч, остальное — литры. */
export function cardUnitKeys(fuelType: FuelCardFuelType | null | undefined): FuelUnitKeys {
  return fuelUnitKeys(fuelType === "electric" ? "electric" : "diesel");
}

/**
 * Считать ли по этой карте лимит и норму от заправок машины держателя.
 * AdBlue — никогда (у заправок нет такого учёта); электро — только у
 * электромобиля; жидкое топливо — только у машины с ДВС. Машины нет — нечего
 * считать, но это отдельный случай (строка говорит «машина не закреплена»).
 */
export function cardMetricsApply(
  cardFuel: FuelCardFuelType | null | undefined,
  vehicleFuel: VehicleFuelType | null | undefined,
): boolean {
  if (!cardFuel || cardFuel === "adblue") return false;
  if (!vehicleFuel) return true;
  return (cardFuel === "electric") === (vehicleFuel === "electric");
}

/**
 * Продукт заправки, который считается «по этой карте» (151). Типы карты и продукта
 * совпадают один в один, а литры разных продуктов не складываются (решение 1): дизель и
 * AdBlue по одной карте — это два счётчика, а не один месячный расход.
 */
export function cardProduct(fuelType: FuelCardFuelType | null | undefined): FuelProduct {
  return fuelType && CARD_FUEL_TYPES.includes(fuelType) ? (fuelType as FuelProduct) : "diesel";
}

/** Пометка нужна только там, где тип неочевиден: электро и AdBlue. Дизель — тишина. */
export function cardBadgeVisible(fuelType: FuelCardFuelType | null | undefined): boolean {
  return fuelType === "electric" || fuelType === "adblue";
}
