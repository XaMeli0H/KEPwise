// Чистая логика мастерской: остатки склада, сроки UVV-проверок, совместимость.
// Без I/O — остаток никогда не хранится в БД, только считается из журнала.
import type { CompatibleModel, WorkshopMovementKind } from "@/types/database";

export function stockBalance(
  movements: { kind: WorkshopMovementKind; quantity: number }[],
): number {
  return movements.reduce(
    (sum, m) => sum + (m.kind === "in" ? m.quantity : -m.quantity),
    0,
  );
}

/** Ниже минимума только при заданном (>0) минимуме. */
export function isLowStock(balance: number, minQuantity: number): boolean {
  return minQuantity > 0 && balance < minQuantity;
}

/**
 * Дата следующей проверки: последняя + интервал в месяцах. Конец месяца
 * зажимается (31.01 + 1 мес = 28.02, не 03.03). null — проверка не требуется
 * либо ещё не проводилась (первую назначает человек).
 */
export function nextCheckDate(
  lastCheckedOn: string | null,
  intervalMonths: number | null,
): string | null {
  if (!lastCheckedOn || !intervalMonths) return null;
  const d = new Date(`${lastCheckedOn}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + intervalMonths, 1));
  const lastDayOfMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDayOfMonth));
  return target.toISOString().slice(0, 10);
}

/** Дней от today до date (обе — ISO yyyy-mm-dd); отрицательно для прошлого. */
export function daysUntil(dateIso: string, todayIso: string): number {
  const ms = new Date(`${dateIso}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/** Пустой список моделей = универсальная позиция. Сравнение без учёта регистра. */
export function itemFitsVehicle(
  models: CompatibleModel[],
  vehicle: { make: string; model: string },
): boolean {
  if (models.length === 0) return true;
  const make = vehicle.make.trim().toLowerCase();
  const model = vehicle.model.trim().toLowerCase();
  return models.some(
    (m) => m.make.trim().toLowerCase() === make && m.model.trim().toLowerCase() === model,
  );
}

/** Оценка стоимости остатков: Σ balance × последняя закупочная цена (без цены — 0). */
export function stockValue(
  rows: { balance: number; lastUnitPrice: number | null }[],
): number {
  return rows.reduce(
    (sum, r) => sum + (r.lastUnitPrice != null && r.balance > 0 ? r.balance * r.lastUnitPrice : 0),
    0,
  );
}

/** Ключ модели для URL и сравнения: «mercedes-benz|sprinter». */
export function modelKey(m: CompatibleModel): string {
  return `${m.make}|${m.model}`.toLowerCase();
}
