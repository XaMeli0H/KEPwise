import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t } from "@/lib/i18n/messages";
import { signOut } from "@/lib/actions/auth";
import { siteUrl } from "@/lib/site";

// Экран для не-платформенной сессии на админском хосте: оболочка `(app)/layout`
// уводит сюда любого, кто вошёл на admin.* без платформенной роли (и через
// форму, и по ссылке приглашения или сброса пароля). Приложение — на siteUrl.
export const metadata = {
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

export default async function NotHerePage() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });
  const siteHost = siteUrl.replace(/^https?:\/\//, "");

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "notHereTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "notHereText")}</p>
      <a
        href={siteUrl}
        className="inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
      >
        {siteHost}
      </a>
      <form action={signOut}>
        <button type="submit" className="min-h-11 px-4 text-sm font-medium text-muted-foreground underline">
          {t(locale, "logout")}
        </button>
      </form>
    </main>
  );
}
