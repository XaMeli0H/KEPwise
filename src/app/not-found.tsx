import Link from "next/link";
import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t } from "@/lib/i18n/messages";

// Кастомная 404 вместо дефолтной англоязычной «This page could not be found».
// Локаль — из выбора пользователя (cookie), иначе язык браузера.
export default async function NotFound() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-extrabold text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "notFoundBody")}</p>
      <Link
        href="/fleet"
        className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
      >
        {t(locale, "backToFleet")}
      </Link>
    </main>
  );
}
