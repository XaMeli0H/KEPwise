import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t, messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/context";
import { EmailChangeResult } from "@/components/auth/email-change-result";

// Куда ведёт ссылка из письма «смена почты входа» (supabase/templates/email-change.html).
// Открыта без входа (src/proxy.ts): письмо часто открывают на другом устройстве.
// Сессию страница не ставит — после смены человек входит обычным образом.
export const metadata = { robots: { index: false } };

export default async function AuthEmailChangePage() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">{t(locale, "emailChangeTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "tagline")}</p>
        <div className="mt-6">
          <I18nProvider locale={locale} messages={messagesFor(locale)}>
            <EmailChangeResult />
          </I18nProvider>
        </div>
      </div>
    </div>
  );
}
