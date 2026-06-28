import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t, messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/context";
import { SetPasswordForm } from "@/components/auth/set-password-form";

// Куда попадает приглашённый по ссылке из письма — задать свой пароль.
export default async function SetPasswordPage() {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">{t(locale, "setYourPassword")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{session.email}</p>
        <div className="mt-6">
          <I18nProvider locale={locale} messages={messagesFor(locale)}>
            <SetPasswordForm />
          </I18nProvider>
        </div>
      </div>
    </div>
  );
}
