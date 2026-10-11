// Чистая логика топливных карт: срок действия, состояние, маска номера. Без I/O.
import type { FuelCardStatus } from "@/types/database";

/** Дней до конца срока карты; отрицательно — просрочена. null — срок не задан. */
export function daysUntilExpiry(validUntil: string | null, todayIso: string): number | null {
  if (!validUntil) return null;
  const ms =
    new Date(`${validUntil}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

export type CardHealth = "ok" | "expiring" | "expired" | "blocked" | "lost" | "archived";

/**
 * Состояние карты одним значением: статус важнее срока — заблокированной картой
 * не заправишься, даже если срок в порядке.
 */
export function cardHealth(
  status: FuelCardStatus,
  validUntil: string | null,
  todayIso: string,
  warnDays = 30,
): CardHealth {
  if (status === "archived") return "archived";
  if (status === "lost") return "lost";
  if (status === "blocked") return "blocked";
  const days = daysUntilExpiry(validUntil, todayIso);
  if (days == null) return "ok";
  if (days < 0) return "expired";
  return days <= warnDays ? "expiring" : "ok";
}

/** Карта требует внимания — подсвечивается и попадает в напоминания. */
export function needsAttention(health: CardHealth): boolean {
  return health === "expiring" || health === "expired" || health === "lost" || health === "blocked";
}

/** Маска номера для списка: последние 4 знака. */
export function maskCardNumber(cardNumber: string): string {
  const clean = cardNumber.trim();
  return clean.length <= 4 ? clean : `•••• ${clean.slice(-4)}`;
}

/**
 * Отклонение факта от нормы в процентах: +27 — перерасход на 27%.
 * null, если нормы или факта нет.
 */
export function overspendPct(actual: number | null, norm: number | null): number | null {
  if (actual == null || norm == null || norm <= 0) return null;
  return Math.round(((actual - norm) / norm) * 100);
}

/**
 * Перерасход: факт строго больше нормы с допуском. Сравнение в целых «процентных долях»
 * (факт × 100 против нормы × (100 + допуск)), чтобы граница не плыла на двоичной дроби.
 */
export function overNorm(per100: number | null, norm: number | null, tolerancePercent: number): boolean {
  if (per100 == null || norm == null || norm <= 0) return false;
  return per100 * 100 > norm * (100 + tolerancePercent);
}

/** Доля выбранного месячного лимита в процентах; null — лимит не задан. */
export function limitProgress(spent: number, limit: number | null): number | null {
  if (limit == null || limit <= 0) return null;
  return Math.round((spent / limit) * 100);
}

/**
 * Цвет полосы лимита по порогам: спокойно до 80 %, предупреждение на подходе,
 * тревога за границей. Полоса — единственный прогресс в строке карты, поэтому
 * цвет читается однозначно.
 */
export function limitTone(pct: number): "success" | "warning" | "danger" {
  if (pct > 100) return "danger";
  return pct >= 80 ? "warning" : "success";
}

/**
 * Разрешённые смены статуса карты (ночной аудит 27.09). Архивная карта возвращается
 * только «в работу»: «Заблокировать» у неё возвращал карту в списки заблокированной,
 * хотя заведена она была по ошибке. Утерянная, наоборот, получает прямой путь в работу
 * («нашлась») — раньше только через «Заблокировать → Разблокировать».
 */
export function statusTransitionAllowed(from: FuelCardStatus, to: FuelCardStatus): boolean {
  if (from === to) return false;
  if (from === "archived") return to === "active";
  return true;
}

/**
 * Передача датой раньше последней записи журнала этой карты (ночной аудит 27.09).
 * Журнал append-only и читается по `occurred_on`: возврат 18.09 после выдачи 20.09
 * встаёт в ленту ПЕРЕД выдачей, и резолвер заправок навсегда считает держателем того,
 * кому карту выдали, хотя на карте держателя уже нет. Тот же день разрешён: внутри дня
 * порядок держит время записи.
 */
export function handoverBeforeLast(occurredOn: string, lastOccurredOn: string | null): boolean {
  return lastOccurredOn != null && occurredOn < lastOccurredOn;
}

/**
 * Формат PIN: только цифры, от 4 до 8. PIN топливной карты — это цифры на
 * терминале АЗС; любая другая строка — опечатка (ночной аудит 27.09: принималась
 * строка любой длины, а пустая молча стирала PIN).
 */
export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export type CardNormSource = "card" | "vehicle";

/**
 * Вердикт «перерасход» для строки карты — тем же порогом, что правило нормы в аудите
 * топлива (решение 32: один порог перерасхода на модуль, `norm_tolerance_percent`). До 27.09
 * реестр карт красил «+5 %» в перерасход (порог 0), а учёт расхода по той же машине за тот
 * же месяц молчал (порог 15 %).
 *
 * Норма — своя у карты, если её задали (это осознанный выбор фирмы: норма водителя), иначе
 * норма машины — та же, по которой судит аудит. Откуда норма, экран подписывает.
 */
export function cardConsumptionVerdict(
  actual: number | null,
  cardNorm: number | null,
  vehicleNorm: number | null,
  tolerancePct: number,
): { norm: number | null; source: CardNormSource | null; pct: number | null; over: boolean } {
  const fromCard = cardNorm != null && cardNorm > 0 ? cardNorm : null;
  const fromVehicle = vehicleNorm != null && vehicleNorm > 0 ? vehicleNorm : null;
  const norm = fromCard ?? fromVehicle;
  const source: CardNormSource | null = fromCard != null ? "card" : fromVehicle != null ? "vehicle" : null;
  const pct = overspendPct(actual, norm);
  const over = overNorm(actual, norm, tolerancePct);
  return { norm, source, pct, over };
}

/**
 * Норма или лимит карты из формы. Ноль значит «без лимита / без нормы» (ночной аудит
 * 27.09: 0 упирался в `check (> 0)` базы и давал немое «Ошибка»). Отрицательное и
 * не-число — ошибка ввода.
 */
export function cardPositiveOrNull(value: number | null | undefined): number | null | "invalid" {
  if (value == null) return null;
  if (!Number.isFinite(value) || value < 0) return "invalid";
  return value === 0 ? null : value;
}

/**
 * Заправки карты за месяц по её продукту — из общей выборки заправок вокруг месяца расхода.
 * По ним реестр выбирает машину, рядом с которой показан расход: расход считается за
 * ЗАВЕРШЁННЫЙ месяц, и машина обязана быть машиной того же месяца, а не выбранного — иначе
 * у текущего месяца стоял бы расход прошлого месяца одной машины и номер другой.
 */
export function cardRowsOfMonth<T extends { card_id: string | null; occurred_local: string; product: string }>(
  rows: readonly T[],
  cardId: string,
  month: string,
  product: string,
): T[] {
  return rows.filter((r) => r.card_id === cardId && r.product === product && r.occurred_local.slice(0, 7) === month);
}

/**
 * Машина, на которой карта ездила в месяце: та, куда легло больше всего литров её
 * заправок за этот месяц (привязка «на момент» — резолвер аудита). Реестр за прошлый
 * месяц раньше брал машину держателя СЕЙЧАС: водитель пересел — и прошлый месяц карты
 * судился по чужой машине.
 */
export function vehicleOfCardMonth(
  rows: { vehicle_id: string | null; liters: number | string }[],
): string | null {
  const byVehicle = new Map<string, number>();
  for (const r of rows) {
    if (!r.vehicle_id) continue;
    byVehicle.set(r.vehicle_id, (byVehicle.get(r.vehicle_id) ?? 0) + Number(r.liters));
  }
  let best: string | null = null;
  let bestLiters = -1;
  for (const [id, liters] of byVehicle) {
    if (liters > bestLiters || (liters === bestLiters && best != null && id < best)) {
      best = id;
      bestLiters = liters;
    }
  }
  return best;
}

/** Месяцы «ГГГГ-ММ» от `from` до `to` включительно, новые первыми. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  for (let i = 0; i < 240 && (y < ty || (y === ty && m <= tm)); i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out.reverse();
}
