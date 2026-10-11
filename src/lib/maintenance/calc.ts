// Pure maintenance math. No I/O.

/** Total repair cost = labour + Σ quantity × unit price of live (not removed) parts. */
export function repairTotal(
  laborCost: number,
  parts: { quantity: number; unit_price: number; removed_at: string | null }[],
): number {
  return parts.reduce(
    (sum, p) => (p.removed_at ? sum : sum + (p.quantity || 0) * (p.unit_price || 0)),
    laborCost || 0,
  );
}

/** True if the vehicle's warranty is still valid on `today` (both ISO YYYY-MM-DD). */
export function isUnderWarranty(
  warrantyExpiresAt: string | null,
  today: string,
): boolean {
  if (!warrantyExpiresAt) return false;
  // ISO dates compare correctly as strings.
  return warrantyExpiresAt >= today;
}

/**
 * Показывать ли счётчик «до ТО».
 *
 * Решение владельца 22.09: пока первое ТО не внесено, счётчика НЕ ДОЛЖНО БЫТЬ ВОВСЕ.
 * У машины, только что заведённой или привезённой импортом, пробег последнего ТО равен
 * нулю, и программа честно считала «до ТО» от нуля плюс интервал — выходило число,
 * которое фирма читала как срок, хотя оно не значило ничего: никто не знает ни когда это
 * ТО делали, ни на каком пробеге. Лучше не показывать ничего, чем показывать выдумку.
 *
 * Ноль здесь — это «неизвестно», а не «ТО было на нулевом пробеге»: новая машина с
 * нулевым пробегом тоже ждёт первой записи.
 */
export function hasServiceBase(lastServiceOdometer: number | null | undefined): boolean {
  return (lastServiceOdometer ?? 0) > 0;
}
