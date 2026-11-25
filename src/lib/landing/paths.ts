// Языковые адреса лендинга (спек 2026-11-24-site-locale-urls) — чистая логика.
//
// У каждого из шести языков свой адрес: `/de`, `/ru`, `/ro`, `/en`, `/tr`, `/pl`.
// Корень `/` текста не отдаёт — только перенаправляет на язык посетителя (решения
// владельца №2 и №3 от 24.11). Причина: пока язык выбирался кукой и браузером на
// одном адресе, поисковик без куки видел только немецкий текст, и запрос на
// русском не мог привести на сайт — русской страницы для него не существовало.
//
// Модуль без словаря и без `copy.ts`: его грузит `proxy.ts` на каждом запросе.

import { LOCALES, resolveRequestLocale, type Locale } from "@/lib/i18n/locales";

/**
 * Заголовок ЗАПРОСА, которым `proxy.ts` сообщает корневому layout язык адреса:
 * `<html lang>` рисует layout, а пути он не знает. Значение чужое, пока его не
 * сверили со списком языков (`landingLocaleOf` / `LOCALES`).
 */
export const LANDING_LOCALE_HEADER = "x-kw-landing-locale";

export function landingPath(locale: Locale): string {
  return `/${locale}`;
}

/** Шесть языковых адресов — для списков публичных путей и карты сайта. */
export const LANDING_PATHS: string[] = LOCALES.map(landingPath);

/**
 * Язык адреса по первому сегменту пути: `/ru` и `/ru/…` → `ru`. Корень, раздел
 * приложения и адрес в другом регистре — null.
 */
export function landingLocaleOf(pathname: string): Locale | null {
  const first = pathname.split("/")[1] ?? "";
  return (LOCALES as string[]).includes(first) ? (first as Locale) : null;
}

/**
 * Язык адреса из заголовка `LANDING_LOCALE_HEADER` — только значение из списка
 * языков. `proxy.ts` чужой заголовок стирает, но запросы со статикой и точкой в
 * пути идут мимо него, а их 404 рисует тот же корневой layout.
 */
export function landingLocaleFromHeader(value: string | null | undefined): Locale | null {
  return (LOCALES as string[]).includes(value ?? "") ? (value as Locale) : null;
}

/**
 * Куда перенаправить с `/`: кука `kepwise-locale` → язык браузера → немецкий.
 * Тот же порядок, что у `/login` (`resolveRequestLocale`), поэтому сайт и форма
 * входа у одного человека говорят на одном языке.
 */
export function landingRedirectPath(opts: {
  cookieLocale?: string | null;
  acceptLanguage?: string | null;
}): string {
  return landingPath(resolveRequestLocale(opts));
}

/**
 * Карта hreflang: шесть версий и `x-default` на корень. Корень перенаправляет по
 * языку — это и есть назначение `x-default`. Адреса относительные: абсолютными
 * их делает `metadataBase` (страницы) или `siteUrl` (карта сайта).
 */
export function landingAlternates(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const l of LOCALES) map[l] = landingPath(l);
  map["x-default"] = "/";
  return map;
}

/** `og:locale` языковой версии (формат Open Graph: язык_СТРАНА). */
export const OG_LOCALE: Record<Locale, string> = {
  de: "de_DE",
  ru: "ru_RU",
  ro: "ro_RO",
  en: "en_GB",
  tr: "tr_TR",
  pl: "pl_PL",
};
