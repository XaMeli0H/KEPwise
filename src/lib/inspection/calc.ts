// src/lib/inspection/calc.ts
// Чистая логика обхода авто: когда следующий осмотр и просрочен ли. Без I/O.

export const INSPECTION_INTERVAL_MONTHS = 2;

/** Дата следующего осмотра = последний осмотр + интервал. null, если осмотров не было. */
export function nextInspectionDue(
  lastInspectedOn: string | null,
  intervalMonths = INSPECTION_INTERVAL_MONTHS,
): string | null {
  if (!lastInspectedOn) return null;
  const d = new Date(`${lastInspectedOn}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() + intervalMonths);
  return d.toISOString().slice(0, 10);
}

/** Нужен ли обход: осмотров не было ИЛИ пора (следующая дата <= сегодня). */
export function isInspectionDue(
  lastInspectedOn: string | null,
  today: string,
  intervalMonths = INSPECTION_INTERVAL_MONTHS,
): boolean {
  if (!lastInspectedOn) return true;
  const due = nextInspectionDue(lastInspectedOn, intervalMonths);
  return due == null || due <= today;
}
