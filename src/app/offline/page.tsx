import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t } from "@/lib/i18n/messages";

// Служебная PWA-страница: краулерам не нужна (в robots.ts тоже закрыта).
export const metadata = {
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

// Server Component: локаль — из выбора пользователя (cookie kepwise-locale),
// иначе язык браузера. SW precache-ит /offline в контексте пользователя (с его
// cookie), поэтому офлайн-копия уже на выбранном языке. Без клиентского JS.
export default async function OfflinePage() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "offlineTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "offlineBody")}</p>
    </main>
  );
}
