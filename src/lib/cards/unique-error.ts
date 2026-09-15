// src/lib/cards/unique-error.ts — нарушение уникальности карты словами (151, решение 13).
// Номер и метка уникальны среди неархивных карт; какой индекс сработал — по имени в тексте ошибки.

export type CardUniqueError = "cardLabelTaken" | "cardNumberTaken";

export function cardUniqueError(
  error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined,
): CardUniqueError | null {
  if (!error || error.code !== "23505") return null;
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  if (text.includes("fuel_cards_label_active_uq")) return "cardLabelTaken";
  if (text.includes("fuel_cards_number_active_uq")) return "cardNumberTaken";
  return null;
}
