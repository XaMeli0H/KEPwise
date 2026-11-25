import Link from "next/link";
import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t } from "@/lib/i18n/messages";
import { LANDING_LOCALE_HEADER, landingLocaleFromHeader, landingPath } from "@/lib/landing/paths";

// Кастомная 404 вместо дефолтной англоязычной «This page could not be found».
// Локаль — из выбора пользователя (cookie), иначе язык браузера.
//
// Под языковым адресом сайта (`/ru/…`, `/de/<неизвестная тема>`) язык и выход
// другие: это посетитель сайта, а не человек в приложении. Язык — из адреса
// (заголовок от proxy.ts), кнопка ведёт на главную этого языка. «В автопарк»
// увела бы гостя на форму входа — тупик (прогулка 25.11).
export default async function NotFound() {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()]);
  const siteLocale = landingLocaleFromHeader(requestHeaders.get(LANDING_LOCALE_HEADER));
  const locale =
    siteLocale ??
    resolveRequestLocale({
      cookieLocale: store.get("kepwise-locale")?.value,
      acceptLanguage: requestHeaders.get("accept-language"),
    });

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-extrabold text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "notFoundBody")}</p>
      {siteLocale ? (
        <a
          href={landingPath(siteLocale)}
          className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
        >
          {t(locale, "backToSite")}
        </a>
      ) : (
        <Link
          href="/fleet"
          className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
        >
          {t(locale, "backToFleet")}
        </Link>
      )}
    </main>
  );
}
