// Гейт доступа по подписке — ЧИСТАЯ логика (без I/O), по образцу src/lib/ai/usage.ts.
// Из строки подписки (или её отсутствия) + текущего момента выводим AccessLevel и флаги.
// Вся математика в UTC (границы — timestamptz). Персистентный status двигает cron
// (subscriptions-sweep); здесь считаем ЗАЩИТНО — верно даже до прогона cron.
import type { BillingContext, Subscription } from "@/types/database";

// Дефолтные длины периодов (переопределяются датами на строке подписки).
export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;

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

/** Полный доступ для орг без подписки (grandfathered) — существующие тенанты не блокируются. */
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
 */
export function deriveBillingContext(
  sub: Subscription | null | undefined,
  now: Date,
): BillingContext {
  if (!sub) return grandfatheredContext();

  const nowMs = now.getTime();
  const trialEnd = ms(sub.trial_ends_at);
  const graceEnd = ms(sub.grace_ends_at);
  const periodEnd = ms(sub.current_period_end);

  const base: BillingContext = {
    status: sub.status,
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: sub.trial_ends_at,
    graceEndsAt: sub.grace_ends_at,
    readOnlySince: sub.read_only_since,
    grandfathered: false,
  };

  switch (sub.status) {
    case "trialing": {
      // Триал активен → полный доступ. Истёк (cron ещё не перевёл в past_due) →
      // защитно оставляем доступ, но сигналим needsPayment.
      if (trialEnd != null && nowMs >= trialEnd) {
        return { ...base, accessLevel: "full", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", inTrial: true, daysLeft: daysUntil(nowMs, trialEnd) };
    }

    case "active":
      return { ...base, accessLevel: "full" };

    case "past_due": {
      // В грейсе → полный доступ с предупреждением; после грейса → read-only.
      if (graceEnd != null && nowMs < graceEnd) {
        return {
          ...base,
          accessLevel: "full",
          inGrace: true,
          needsPayment: true,
          daysLeft: daysUntil(nowMs, graceEnd),
        };
      }
      return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
    }

    case "read_only":
      return { ...base, accessLevel: "read_only", needsPayment: true };

    case "canceled": {
      // Оплачено до конца периода → полный доступ; после → read-only.
      if (periodEnd != null && nowMs < periodEnd) {
        return { ...base, accessLevel: "full", daysLeft: daysUntil(nowMs, periodEnd) };
      }
      return { ...base, accessLevel: "read_only", needsPayment: true };
    }

    case "suspended":
      return { ...base, accessLevel: "blocked", needsPayment: true };

    default:
      // Неизвестный статус — не блокируем (fail-open), но помечаем needsPayment.
      return { ...base, accessLevel: "full", needsPayment: true };
  }
}

/** Короткий доступ-хелпер, если нужен только уровень. */
export function billingAccessLevel(sub: Subscription | null | undefined, now: Date) {
  return deriveBillingContext(sub, now).accessLevel;
}
