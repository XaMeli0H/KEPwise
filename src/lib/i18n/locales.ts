// src/lib/i18n/locales.ts — список языков и выбор языка запроса. БЕЗ словаря.
//
// Живёт отдельно от messages.ts нарочно: словарь — это все шесть языков
// (~1 МБ), и клиентский компонент, импортировавший из messages.ts хоть одну
// константу, тянул его в браузер целиком. Замер 25.09: автопарк, планирование
// и туры грузили лишние 330 КБ сжатого JavaScript — переключатель языка и
// ещё несколько компонентов брали отсюда LOCALES и t(). messages.ts эти имена
// переэкспортирует, серверный код ничего не заметил.

export type Locale = "de" | "ru" | "ro" | "en" | "tr" | "pl";

export const LOCALES: Locale[] = ["de", "ru", "ro", "en", "tr", "pl"];

export const LOCALE_LABELS: Record<Locale, string> = {
  de: "Deutsch",
  ru: "Русский",
  ro: "Română",
  en: "English",
  tr: "Türkçe",
  pl: "Polski",
};

export function resolveLocale(value: string | null | undefined): Locale {
  return (LOCALES as string[]).includes(value ?? "") ? (value as Locale) : "de";
}

/** First supported locale from an Accept-Language header (e.g. "ru-RU,ru;q=0.9,en"). */
export function localeFromAcceptLanguage(
  header: string | null | undefined,
): Locale | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const base = part.split(";")[0].trim().toLowerCase().split("-")[0];
    if ((LOCALES as string[]).includes(base)) return base as Locale;
  }
  return null;
}

/**
 * Effective UI locale. Priority: explicit choice (cookie) → an explicitly chosen
 * non-default profile locale → browser language → German. This makes a fresh
 * visitor get their browser language, while a saved manual choice always wins.
 */
export function resolveRequestLocale(opts: {
  cookieLocale?: string | null;
  profileLocale?: string | null;
  acceptLanguage?: string | null;
}): Locale {
  const { cookieLocale, profileLocale, acceptLanguage } = opts;
  if (cookieLocale && (LOCALES as string[]).includes(cookieLocale)) {
    return cookieLocale as Locale;
  }
  if (profileLocale && profileLocale !== "de" && (LOCALES as string[]).includes(profileLocale)) {
    return profileLocale as Locale;
  }
  return localeFromAcceptLanguage(acceptLanguage) ?? "de";
}
