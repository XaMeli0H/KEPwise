import "server-only";

// Ключи VAPID для Web Push (203). Заводит владелец в Vercel → Settings →
// Environment Variables (Production), приватный — Sensitive; локально — в
// `.env.local`. Нет хотя бы одного ключа — push выключен целиком и тихо:
// рассылка ничего не шлёт (одна строка в лог на процесс), а кнопка
// «Включить уведомления» не рисуется (публичный ключ в браузер не уходит).
//
// Публичный ключ отдаёт браузеру страница (проп), а не `NEXT_PUBLIC_…`: так
// кнопка видна только когда на сервере есть И приватный ключ, и один набор
// переменных не может разъехаться между сборкой и рантаймом.

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let warned = false;

export function vapidConfig(): VapidConfig | null {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = process.env.WEB_PUSH_SUBJECT?.trim() || "mailto:info@kepwise.de";
  if (!publicKey || !privateKey) {
    if (!warned) {
      warned = true;
      console.warn("[push] WEB_PUSH_VAPID_PUBLIC_KEY / WEB_PUSH_VAPID_PRIVATE_KEY не заданы — push выключен");
    }
    return null;
  }
  return { publicKey, privateKey, subject };
}

/** Публичный ключ для браузера; null — push на сервере не настроен, кнопку не показываем. */
export function pushPublicKey(): string | null {
  return vapidConfig()?.publicKey ?? null;
}
