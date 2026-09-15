import { describe, expect, it } from "vitest";
import { cardUniqueError } from "./unique-error";

describe("cardUniqueError", () => {
  it("различает индекс метки и индекс номера по имени", () => {
    expect(cardUniqueError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "fuel_cards_label_active_uq"',
    })).toBe("cardLabelTaken");
    expect(cardUniqueError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "fuel_cards_number_active_uq"',
    })).toBe("cardNumberTaken");
  });

  it("чужая уникальность и другие коды — не про карту", () => {
    expect(cardUniqueError({ code: "23505", message: 'unique constraint "fuel_cards_pkey"' })).toBeNull();
    expect(cardUniqueError({ code: "42501", message: "fuel_cards_label_active_uq" })).toBeNull();
    expect(cardUniqueError(null)).toBeNull();
  });
});
