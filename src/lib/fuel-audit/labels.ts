// src/lib/fuel-audit/labels.ts — ключи подписи и единицы продукта заправки.
// Переиспользуем существующие ключи названий продуктов (те же, что у топливных
// карт, src/lib/cards/units.ts) и единиц (src/lib/fuel/units.ts): «other» у
// карт и машин не бывает, поэтому для него единственный новый ключ.
import type { FuelProduct } from "@/types/database";

const PRODUCT_LABEL_KEY: Record<FuelProduct, string> = {
  diesel: "fuelDiesel",
  petrol: "fuelPetrol",
  electric: "fuelElectric",
  adblue: "fuelAdblue",
  other: "fuelProductOther",
};

export function productLabelKey(p: FuelProduct): string {
  return PRODUCT_LABEL_KEY[p];
}

/** Электро считается в кВт·ч, всё остальное — в литрах (короткая форма, «121 л»). */
export function productUnitKey(p: FuelProduct): string {
  return p === "electric" ? "fuelKwh" : "fuelLitersUnit";
}
