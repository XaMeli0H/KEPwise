// Чистые правила APNs (нативный push iOS): как читать ответ Apple, как собрать
// тело и что считать токеном. Без `server-only` — тестируется и читается из любого места.
import type { PushPayload } from "./send-server";

export type ApnsEnv = "production" | "sandbox";
export type ApnsVerdict = "ok" | "dead" | "retry-sandbox" | "provider" | "device-failure";

/**
 * Что значит ответ Apple. `dead` — токен больше не годится, строку удаляем;
 * `retry-sandbox` — токен, вероятно, от dev-сборки: пробуем песочницу;
 * `provider` — беда на нашей стороне или у Apple (ключ, лимит, сеть): токен не трогаем
 * и отказ ему не засчитываем; `device-failure` — прочий отказ именно по этому устройству.
 */
export function classifyApnsResponse(status: number | null, reason: string | null, env: ApnsEnv): ApnsVerdict {
  if (status === null) return "provider";
  if (status === 200) return "ok";
  if (status === 410 || reason === "Unregistered") return "dead";
  if (status === 400 && reason === "DeviceTokenNotForTopic") return "dead";
  if (status === 400 && reason === "BadDeviceToken") return env === "production" ? "retry-sandbox" : "dead";
  if (status === 403 || status === 429 || status >= 500) return "provider";
  return "device-failure";
}

/** Тело уведомления открытым текстом: alert, звук, бейдж (если известен), thread по теме. */
export function buildApnsBody(p: PushPayload, badge: number | null): object {
  const aps: Record<string, unknown> = {
    alert: { title: p.title, body: p.body },
    sound: "default",
    "thread-id": p.tag,
  };
  if (badge !== null) aps.badge = badge;
  return { aps, url: p.url, companyId: p.companyId };
}

const TOKEN_RE = /^[0-9a-f]{64,200}$/;

/**
 * Токен из оболочки — к виду, который хранит база: без пробелов, нижний регистр.
 * Плагин push оболочки собирает hex через "%02X" — заглавными буквами.
 */
export function normalizeApnsToken(t: unknown): unknown {
  return typeof t === "string" ? t.trim().toLowerCase() : t;
}

/** Токен устройства APNs — hex в нижнем регистре (уже нормализованный). */
export function isApnsToken(t: unknown): t is string {
  return typeof t === "string" && TOKEN_RE.test(t);
}
