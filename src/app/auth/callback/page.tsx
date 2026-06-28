import { cookies, headers } from "next/headers";
import { resolveRequestLocale, t, messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/context";
import { SetPasswordForm } from "@/components/auth/set-password-form";

// Куда ведёт ссылка из письма-приглашения. Сессию ставит сам компонент формы
// (токен приходит в URL — хэш/code/token_hash), затем человек задаёт пароль.
export default async function AuthCallbackPage() {
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">{t(locale, "setYourPassword")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "tagline")}</p>
        <div className="mt-6">
          <I18nProvider locale={locale} messages={messagesFor(locale)}>
            <SetPasswordForm />
          </I18nProvider>
        </div>
      </div>
    </div>
  );
}
