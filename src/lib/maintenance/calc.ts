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

/** Закрытое плановое ТО в том виде, в каком его знает счётчик «до ТО». */
export type DoneServiceRepair = {
  /** Дата, когда ТО СДЕЛАЛИ (не когда завели запись). */
  occurred_on: string;
  /** Пробег в день ТО; null — не вписали. */
  odometer: number | null;
};

/**
 * Пробег, от которого считается следующее ТО: пробег ПОСЛЕДНЕГО закрытого ТО.
 *
 * До 22.09 счётчик обнулялся текущим пробегом машины в момент закрытия записи, и
 * ТО, занесённое задним числом, ломало расчёт: замену сделали на 25 000, запись
 * завели, когда на одометре 40 000, — и программа считала следующее ТО от 40 000,
 * то есть «подарила» машине 15 000 км пробега. Занести историю было нельзя вовсе.
 *
 * Решает ДАТА ТО, а не дата записи: старое ТО, занесённое позже нового, счётчик
 * назад не тянет. Равные даты — побеждает больший пробег (тот же день, но позже).
 * Пробег в записи пуст — берём текущий: «ТО сделали сейчас», это прежнее поведение.
 *
 * Пусто (закрытых ТО нет) — null: счётчик не трогаем, там значение из карточки
 * машины или из импорта, и перебивать его нечем.
 */
export function lastServiceOdometer(
  rows: DoneServiceRepair[],
  currentOdometer: number,
): number | null {
  let best: DoneServiceRepair | null = null;
  for (const row of rows) {
    if (!row.occurred_on) continue;
    if (
      !best ||
      row.occurred_on > best.occurred_on ||
      (row.occurred_on === best.occurred_on &&
        (row.odometer ?? currentOdometer) > (best.odometer ?? currentOdometer))
    ) {
      best = row;
    }
  }
  if (!best) return null;
  return best.odometer ?? currentOdometer;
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
