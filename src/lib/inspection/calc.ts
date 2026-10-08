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
  // Конец месяца зажимаем: 31.12 + 2 мес = 28.02, а не 03.03. `setUTCMonth`
  // перескакивал через короткий месяц, и срок молча уезжал на несколько дней
  // вместе с напоминаниями. Мастерская (workshop/logic.ts) считала верно —
  // два модуля давали разный ответ на один вопрос.
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + intervalMonths, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.toISOString().slice(0, 10);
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

/**
 * Обход ли это (237, связанные фирмы). Строка `origin = 'transfer'` переносит срок
 * огнетушителя при передаче машины из связанной фирмы: обхода у получателя не было,
 * поэтому «последний обход», график и счётчики обходов её пропускают. Срок огнетушителя
 * (`currentFxDue`) читается из ВСЕХ строк, и из перенесённой тоже. Строка без колонки
 * (старый выбор полей) — обход.
 */
export function isInspectionRound(row: { origin?: string | null }): boolean {
  return row.origin !== "transfer";
}

/**
 * Последний обход каждой машины по строкам, отсортированным «новые сверху»; перенос
 * срока огнетушителя (`isInspectionRound`) не считается.
 */
export function latestRoundByVehicle(
  rowsNewestFirst: readonly {
    vehicle_id: string;
    inspected_on: string;
    condition: number | null;
    odometer: number | null;
    origin?: string | null;
  }[],
): Map<string, { inspected_on: string; condition: number | null; odometer: number | null }> {
  const latest = new Map<string, { inspected_on: string; condition: number | null; odometer: number | null }>();
  for (const i of rowsNewestFirst) {
    if (!isInspectionRound(i) || latest.has(i.vehicle_id)) continue;
    latest.set(i.vehicle_id, { inspected_on: i.inspected_on, condition: i.condition, odometer: i.odometer });
  }
  return latest;
}
