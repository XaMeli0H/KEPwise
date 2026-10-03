import Link from "next/link";
import { cookies, headers } from "next/headers";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, resolveRequestLocale, t } from "@/lib/i18n/messages";

// 404 внутри раздела «Сотрудники» (решение прогулки 03.10 № 10): текст тот же,
// что у корневой страницы, но ответ стоит справа от колонки списка — меню и
// колонка на месте, ссылка ведёт к списку, а не в автопарк.
export default async function EmployeeNotFound() {
  const session = await getSessionContext();
  const store = await cookies();
  const locale = session?.profile?.locale
    ? resolveLocale(session.profile.locale)
    : resolveRequestLocale({
        cookieLocale: store.get("kepwise-locale")?.value,
        acceptLanguage: (await headers()).get("accept-language"),
      });

  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-extrabold text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "notFoundBody")}</p>
      <Link
        href="/employees"
        className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
      >
        {t(locale, "backToEmployees")}
      </Link>
    </div>
  );
}
