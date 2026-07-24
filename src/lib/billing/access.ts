// Гейт доступа по подписке — ЧИСТАЯ логика (без I/O). Из строки подписки + текущего
// момента выводим AccessLevel и флаги. Вся математика в UTC. Персистентный статус двигает
// cron (subscriptions-sweep); здесь считаем ЗАЩИТНО — верно даже до прогона cron.
import type { BillingContext, Subscription } from "@/types/database";

// Длина триала по умолчанию (переопределяется датой trial_ends_at на строке).
export const TRIAL_DAYS = 30;

const DAY_MS = 86_400_000;

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Целые дни от now до boundary (вверх); прошедшая граница ⇒ 0. */
function daysUntil(nowMs: number, boundary: number | null): number | null {
  if (boundary == null) return null;
  return Math.max(0, Math.ceil((boundary - nowMs) / DAY_MS));
}

/** Полный доступ для орг без подписки (grandfathered) — не блокируем существующие тенанты. */
export function grandfatheredContext(): BillingContext {
  return {
    status: "none",
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: null,
    graceEndsAt: null,
    readOnlySince: null,
    grandfathered: true,
  };
}

/**
 * Выводит биллинг-контекст из подписки на момент `now`.
 * Отсутствие подписки ⇒ полный доступ (grandfathered).
 * Статусы: trialing → active → read_only. Уровни: full | read_only.
 */
export function deriveBillingContext(
  sub: Subscription | null | undefined,
  now: Date,
): BillingContext {
  if (!sub) return grandfatheredContext();

  const nowMs = now.getTime();
  const trialEnd = ms(sub.trial_ends_at);
  const periodEnd = ms(sub.current_period_end);

  const base: BillingContext = {
    status: sub.status,
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: sub.trial_ends_at,
    graceEndsAt: null,
    readOnlySince: sub.read_only_since,
    grandfathered: false,
  };

  switch (sub.status) {
    case "trialing": {
      // Истёкший триал (cron ещё не перевёл) ⇒ защитно read_only.
      if (trialEnd != null && nowMs >= trialEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", inTrial: true, daysLeft: daysUntil(nowMs, trialEnd) };
    }

    case "active": {
      // Оплаченный период истёк ⇒ защитно read_only. Без даты окончания ⇒ бессрочно.
      if (periodEnd != null && nowMs >= periodEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", daysLeft: daysUntil(nowMs, periodEnd) };
    }

    case "read_only":
      return { ...base, accessLevel: "read_only", needsPayment: true };

    default:
      // Неизвестный статус — не блокируем (fail-open), помечаем needsPayment.
      return { ...base, accessLevel: "full", needsPayment: true };
  }
}

/** Короткий доступ-хелпер, если нужен только уровень. */
export function billingAccessLevel(sub: Subscription | null | undefined, now: Date) {
  return deriveBillingContext(sub, now).accessLevel;
}

/**
 * Новый current_period_end при продлении на `days`: наращиваем от max(текущий конец, now),
 * чтобы «+30 дней» на активной подписке добавляло к остатку, а на истёкшей — считало от now.
 */
export function extendedPeriodEnd(
  currentEndIso: string | null,
  now: Date,
  days: number,
): string {
  const base = Math.max(ms(currentEndIso) ?? now.getTime(), now.getTime());
  return new Date(base + days * DAY_MS).toISOString();
}

/** Конец триала от даты создания орг: created_at + TRIAL_DAYS дней (ISO).
 *  «Пробный» всегда отсчитывается со дня создания, а не наследует старую дату оплаты. */
export function trialEndsAtFrom(createdIso: string | null | undefined): string {
  const base = ms(createdIso) ?? Date.now();
  return new Date(base + TRIAL_DAYS * DAY_MS).toISOString();
}
