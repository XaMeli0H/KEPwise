// Чистая логика мастерской: остатки склада, сроки UVV-проверок, совместимость.
// Без I/O — остаток никогда не хранится в БД, только считается из журнала.
import type { CompatibleModel, WorkshopMovementKind } from "@/types/database";
import { planKey, type VehicleLite } from "./service-plan";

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

/**
 * Элемент списка совместимости. Зеркалит CompatibleModel из БД после миграции 246
 * (ключи и годы); здесь структурный тип, чтобы не зависеть от порядка правок types.
 */
export type CompatibleModelLike = {
  make: string;
  model: string;
  make_key?: string;
  model_key?: string;
  year_from?: number | null;
  year_to?: number | null;
};

/**
 * Подходит ли позиция машине — по правилу регламента: ключ марки и модели
 * (`planKey`) и годы выпуска. Пустой список = универсальная позиция. Машина без
 * года проходит по ключам (позиция не должна пропадать из выбора из-за пустого поля).
 */
export function itemFitsVehicle(
  item: { compatible_models: CompatibleModelLike[] },
  vehicle: VehicleLite,
): boolean {
  if (item.compatible_models.length === 0) return true;
  const make = planKey(vehicle.make);
  const model = planKey(vehicle.model);
  const year = vehicle.year ?? null;
  return item.compatible_models.some((m) => {
    if ((m.make_key ?? planKey(m.make)) !== make) return false;
    if ((m.model_key ?? planKey(m.model)) !== model) return false;
    if (year == null) return true;
    if (m.year_from != null && year < m.year_from) return false;
    if (m.year_to != null && year > m.year_to) return false;
    return true;
  });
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

/**
 * Состояние UVV-проверки оборудования (M4, 27.09).
 *
 * Проверка с «Mängel» — это НЕ пройденная проверка. До 27.09 любая последняя
 * запись двигала срок следующей и печатала «UVV пройден»: подъёмник с найденным
 * дефектом выглядел исправным ещё год, а напоминание замолкало. Теперь:
 * - срок следующей считается от последней ПРОЙДЕННОЙ проверки;
 * - последняя запись с замечаниями = открытый дефект: жёлтое предупреждение,
 *   которое держится, пока не будет записана пройденная проверка;
 * - просроченный срок важнее дефекта (красное);
 * - пройденной проверки нет — срок от первой записи журнала или дня заведения
 *   (T4, 27.09), иначе просрочка была недостижима.
 *
 * `checks` — журнал одной единицы, новые сверху (порядок запроса).
 */
export type UvvState = {
  kind: "none" | "first_due" | "defect_open" | "overdue" | "due_soon" | "ok";
  /** Последняя пройденная проверка. */
  lastPassedOn: string | null;
  /** Дата последней проверки с замечаниями, если после неё не было пройденной. */
  defectOn: string | null;
  /** Срок следующей проверки — от последней пройденной. */
  nextCheckOn: string | null;
};

export const UVV_WARN_DAYS = 30;

export function uvvState(
  checks: { checked_on: string; result: string }[],
  intervalMonths: number | null,
  today: string,
  /**
   * С какого дня единица в работе (дата заведения в поясе фирмы). Нужна, когда
   * пройденной проверки ещё нет (T4, 27.09): иначе срока не было вовсе, и подъёмник
   * без единой пройденной проверки оставался «нужна первая проверка» годами —
   * просрочка была недостижима, «просрочено важнее дефекта» не срабатывало никогда.
   */
  sinceOn: string | null = null,
): UvvState {
  const passed = checks.find((c) => c.result === "passed") ?? null;
  const latest = checks[0] ?? null;
  const lastPassedOn = passed?.checked_on ?? null;
  const defectOn = latest && latest.result !== "passed" ? latest.checked_on : null;
  // Пройденной нет — срок первой считаем от САМОЙ РАННЕЙ записи журнала (проверку
  // провели, но с замечаниями), а без записей — от дня заведения единицы.
  const firstCheckOn = checks.length ? checks[checks.length - 1].checked_on : null;
  const base = lastPassedOn ?? firstCheckOn ?? sinceOn;
  const nextCheckOn = nextCheckDate(base, intervalMonths);
  if (!intervalMonths) return { kind: "none", lastPassedOn, defectOn, nextCheckOn: null };
  // Просрочено важнее дефекта и важнее «первой проверки».
  if (nextCheckOn && nextCheckOn < today) return { kind: "overdue", lastPassedOn, defectOn, nextCheckOn };
  if (defectOn) return { kind: "defect_open", lastPassedOn, defectOn, nextCheckOn };
  if (!lastPassedOn || !nextCheckOn) return { kind: "first_due", lastPassedOn, defectOn, nextCheckOn };
  if (daysUntil(nextCheckOn, today) <= UVV_WARN_DAYS) return { kind: "due_soon", lastPassedOn, defectOn, nextCheckOn };
  return { kind: "ok", lastPassedOn, defectOn, nextCheckOn };
}
