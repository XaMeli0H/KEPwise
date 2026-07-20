import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t, messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/context";
import { ResetPasswordFlow } from "@/components/auth/reset-password-flow";

// Куда ведёт ссылка из письма сброса пароля. Сессию ставит сам компонент
// (токен в URL), затем — код 2FA (если включена) и форма нового пароля.
export const metadata = { robots: { index: false } };

export default async function AuthResetPage() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">{t(locale, "resetPassword")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "tagline")}</p>
        <div className="mt-6">
          <I18nProvider locale={locale} messages={messagesFor(locale)}>
            <ResetPasswordFlow />
          </I18nProvider>
        </div>
      </div>
    </div>
  );
}
