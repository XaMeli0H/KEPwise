// Коды проверки входа «Инвентаря» → ключи словаря с объяснением.
//
// Действия кидают `ActionError(<ключ>)`, формы (Task 6) показывают ту же причину
// у поля ещё до отправки: `validateItemInput`/`prepareItemInput` дают код и поле,
// этот модуль — текст. Отказы самой базы переводит `explainDbError` (RAISED).
//
// Не "use server": это данные, а не действия.

export const ITEM_INPUT_ERROR_KEYS: Record<string, string> = {
  name_required: "invErrNameRequired",
  name_too_long: "invErrNameTooLong",
  number_too_long: "invErrNumberTooLong",
  number_required: "invErrNumberRequired",
  field_too_long: "invErrFieldTooLong",
  cost_negative: "invErrCostNegative",
  quantity_negative: "invErrQuantityNegative",
  // NaN, Infinity, строка вместо числа, больше numeric(12,2) — одна причина:
  // «это не число» (отложенная мелочь Task 4, закрыта в действиях).
  quantity_invalid: "invErrQuantityInvalid",
  piece_quantity: "invErrPieceQuantity",
  stock_serial: "invErrStockSerial",
  stock_quantity_required: "invErrStockQuantityRequired",
  kind_immutable: "invErrKindImmutable",
  quantity_via_booking: "invErrImmutable",
  date_invalid: "errDateInvalid",
  value_unsupported: "errValueUnsupported",
  place_name_invalid: "invErrPlaceNameInvalid",
  reason_missing: "invErrReasonMissing",
};

/** Ключ словаря для кода проверки; незнакомый код — «значение не подходит». */
export function itemInputErrorKey(code: string): string {
  return ITEM_INPUT_ERROR_KEYS[code] ?? "errValueUnsupported";
}
