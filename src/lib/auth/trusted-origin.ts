// Куда вести человека из письма: только на свой сайт.
//
// Ссылка «Сбросить пароль» строится от адреса, с которого пришёл запрос, — чтобы с
// кабинета платформы человек вернулся в кабинет, а локально — на 127.0.0.1. Но заголовок
// Origin присылает клиент, и запрос, сделанный не из браузера, может поставить туда что
// угодно. Раньше от чужого адреса спасал только список Redirect URLs в кабинете Supabase;
// одна запись со звёздочкой — и ссылка из настоящего письма KEPwise вела бы на чужой сайт
// с токеном сброса (проверка безопасности 12.11). Список здесь от настроек не зависит.

import { siteUrl } from "@/lib/site";
import { adminHost } from "@/lib/auth/admin-host";

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Origin из заголовка, если это наш сайт, кабинет платформы или локальный стенд; иначе сайт. */
export function trustedOrigin(
  header: string | null | undefined,
  env: string | undefined = process.env.NODE_ENV,
  admin: string | null = adminHost(),
): string {
  const fallback = originOf(siteUrl) ?? "https://kepwise.de";
  const origin = header ? originOf(header) : null;
  if (!origin) return fallback;
  if (origin === fallback) return origin;
  if (admin && origin === `https://${admin}`) return origin;
  if (env !== "production") {
    const host = new URL(origin).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) return origin;
  }
  return fallback;
}
