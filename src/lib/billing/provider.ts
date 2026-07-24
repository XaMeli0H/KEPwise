// Шов платёжного провайдера (БЕЗ SDK). Реальный Paddle/Stripe реализует этот интерфейс
// позже: verifySignature (HMAC вебхука) + parseEvent (маппинг события провайдера →
// NormalizedEvent). Сейчас — StubProvider, который ничего не принимает (провайдер не подключён).
import type { SubscriptionStatus } from "@/types/database";

export type NormalizedEventType = "activated" | "past_due" | "canceled" | "payment_succeeded";

export interface NormalizedEvent {
  type: NormalizedEventType;
  organizationId: string;
  providerSubscriptionId?: string;
  providerCustomerId?: string;
  eventId?: string; // для идемпотентности (дедуп)
  metadata?: Record<string, unknown>;
}

export interface BillingProvider {
  name: "paddle" | "stripe" | "stub";
  /** Проверка подписи вебхука. Без валидной подписи событие НЕ обрабатывается. */
  verifySignature(rawBody: string, headers: Record<string, string>): boolean;
  /** Разбор тела вебхука в нормализованное событие (null = не наше/не поддержано). */
  parseEvent(rawBody: string): NormalizedEvent | null;
}

// Заглушка: провайдер не подключён — ничего не принимаем (webhook вернёт 401).
export const StubProvider: BillingProvider = {
  name: "stub",
  verifySignature() {
    return false;
  },
  parseEvent() {
    return null;
  },
};

/** Активный провайдер. Позже: выбор по env (paddle|stripe) и подключение реализации. */
export function getBillingProvider(): BillingProvider {
  return StubProvider;
}

/** Маппинг нормализованного события провайдера → целевой статус подписки (3 статуса).
 *  Неоплата/отмена ⇒ read_only (только чтение), оплата ⇒ active. */
export function eventToStatus(type: NormalizedEventType): SubscriptionStatus | null {
  switch (type) {
    case "activated":
    case "payment_succeeded":
      return "active";
    case "past_due":
    case "canceled":
      return "read_only";
    default:
      return null;
  }
}
