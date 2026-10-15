// Чистые правила APNs (нативный push iOS): как читать ответ Apple, как собрать
// тело и что считать токеном. Без `server-only` — тестируется и читается из любого места.
import type { PushPayload } from "./send-server";

export type ApnsEnv = "production" | "sandbox";
export type ApnsVerdict = "ok" | "dead" | "retry-sandbox" | "provider";

/** Причины, по которым Apple говорит именно про устройство: оно больше не получит. */
const DEAD_REASONS = new Set(["Unregistered", "ExpiredToken", "DeviceTokenNotForTopic"]);

/**
 * Что значит ответ Apple — список разрешённых, а не запрещённых: подписку
 * стирает только то, что точно говорит «этого устройства больше нет».
 *  * `dead` — 410, `Unregistered`, `ExpiredToken`, `DeviceTokenNotForTopic`,
 *    `BadDeviceToken` на sandbox: строку удаляем;
 *  * `retry-sandbox` — `BadDeviceToken` на production: токен, вероятно, от
 *    сборки из Xcode — пробуем песочницу;
 *  * `provider` — всё остальное (наш ключ, тема, тело, лимит, сеть, 5xx,
 *    неизвестная причина): только лог. Наша ошибка не должна стирать подписки
 *    (спек, анти-цель): опечатка в env за ночь иначе сняла бы всех.
 */
export function classifyApnsResponse(status: number | null, reason: string | null, env: ApnsEnv): ApnsVerdict {
  if (status === 200) return "ok";
  if (status === 410) return "dead";
  if (reason !== null && DEAD_REASONS.has(reason)) return "dead";
  if (reason === "BadDeviceToken") return env === "production" ? "retry-sandbox" : "dead";
  return "provider";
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
