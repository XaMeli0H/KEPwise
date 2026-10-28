// Pure maintenance math. No I/O.

/**
 * Сумма до центов. ОДИН помощник на экраны ремонта, досье, выгрузку и ассистента:
 * хвосты float (0.1 + 0.2) на экран не попадают.
 */
export function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Сумма строки запчасти, до центов. С 279 у запчасти со склада сумма точная по партиям
 * (`line_total`), а `unit_price` округлена для показа: 1 × 2,50 + 2 × 3,00 = 8,50, а
 * 3 × 2,83 дало бы 8,49. Есть `line_total` — берём её; нет (старые строки, разовая покупка
 * без колонки в выборке) — количество × цена.
 */
export function partLineCost(p: { quantity: number; unit_price: number; line_total?: number | null }): number {
  if (p.line_total != null) return cents(Number(p.line_total));
  return cents((p.quantity || 0) * (p.unit_price || 0));
}

/**
 * Total repair cost = labour + Σ line costs of live (not removed) parts.
 *
 * Одно правило округления на всё приложение: каждая строка запчасти округляется до центов,
 * затем строки складываются — итог равен сумме того, что напечатано в карточке. Раньше
 * список и статистика складывали сырые произведения и округляли один раз: две строки
 * 0,5 × 0,99 давали 0,99 в списке и 1,00 в карточке.
 */
export function repairTotal(
  laborCost: number,
  parts: { quantity: number; unit_price: number; removed_at: string | null; line_total?: number | null }[],
): number {
  return cents(parts.reduce((sum, p) => (p.removed_at ? sum : sum + partLineCost(p)), cents(laborCost || 0)));
}

/** Сумма итогов нескольких ремонтов (месяц, год, машина) — тем же правилом, без хвостов. */
export function sumTotals(totals: number[]): number {
  return cents(totals.reduce((s, n) => s + n, 0));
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
