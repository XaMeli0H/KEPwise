import { headers } from "next/headers";
import { resolveLocale, t } from "@/lib/i18n/messages";

// Server Component: pick locale from the Accept-Language header. This renders
// correctly when online, and the SW precaches /offline at install time (in the
// user's browser context, so with their Accept-Language) — so the cached copy
// served offline is already in the right language. No client JS needed.
export default async function OfflinePage() {
  const acceptLanguage = (await headers()).get("accept-language") ?? "";
  const locale = resolveLocale(acceptLanguage.slice(0, 2).toLowerCase());

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "offlineTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t(locale, "offlineBody")}</p>
    </main>
  );
}
