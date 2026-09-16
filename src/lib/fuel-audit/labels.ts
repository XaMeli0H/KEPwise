// src/lib/fuel-audit/labels.ts — ключи подписи и единицы продукта заправки.
// Переиспользуем существующие ключи названий продуктов (те же, что у топливных
// карт, src/lib/cards/units.ts) и единиц (src/lib/fuel/units.ts): «other» у
// карт и машин не бывает, поэтому для него единственный новый ключ.
import type { FuelProduct, FuelTransactionResolution } from "@/types/database";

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

/**
 * Чип привязки. У `resolved` чипа нет: обычная строка ничего не объясняет, а чип
 * «всё хорошо» на каждой строке списка превращается в шум и прячет проблемные.
 */
const RESOLUTION_KEY: Record<FuelTransactionResolution, string | null> = {
  resolved: null,
  no_card: "fuelResolutionNoCard",
  no_holder: "fuelResolutionNoHolder",
  no_vehicle: "fuelResolutionNoVehicle",
  override: "fuelResolutionOverride",
};

export function resolutionLabelKey(r: FuelTransactionResolution): string | null {
  return RESOLUTION_KEY[r];
}

/**
 * Код ошибки строки выписки (адаптер провайдера и план импорта) → ключ словаря.
 * Человек видит причину, а не «duplicate_row»: строку в файле он правит сам, и без
 * причины не поймёт, что именно править. Коды приходят из двух мест — `providers/hoyer.ts`
 * (bad_*) и `import-plan.ts` (duplicate_row); сторож labels.test.ts сверяет, что новый код
 * там не останется без перевода.
 */
const ROW_ERROR_KEY: Record<string, string> = {
  duplicate_row: "fuelRowErrDuplicate",
  bad_date: "fuelRowErrDate",
  bad_liters: "fuelRowErrLiters",
  bad_amount: "fuelRowErrAmount",
  bad_card: "fuelRowErrCard",
};

export const STATEMENT_ROW_ERROR_CODES = Object.keys(ROW_ERROR_KEY);

/** Неизвестный код — общий «error»: лучше «Ошибка», чем snake_case на экране. */
export function statementRowErrorKey(code: string): string {
  return ROW_ERROR_KEY[code] ?? "error";
}
