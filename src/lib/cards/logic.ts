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

/** Первое число текущего месяца в ISO — граница, на которой лимит обнуляется. */
export function monthStart(todayIso: string): string {
  return `${todayIso.slice(0, 7)}-01`;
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
