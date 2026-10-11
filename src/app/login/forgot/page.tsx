import { cookies, headers } from "next/headers";
import Script from "next/script";
import { requestPasswordReset } from "@/lib/actions/auth";
import { LoginSubmit } from "@/components/auth/login-submit";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { Input, Label } from "@/components/ui/input";
import { t, resolveRequestLocale } from "@/lib/i18n/messages";

// «Забыл пароль»: поле email → письмо со ссылкой на /auth/reset. Ответ всегда
// нейтральный (?sent=1) — по нему нельзя понять, существует ли аккаунт.
export const metadata = { robots: { index: false } };

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const params = await searchParams;

  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  // Как на /login: капча активна при наличии публичного site key —
  // Supabase требует её токен и для запроса сброса пароля.
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">{t(locale, "resetPassword")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "forgotPasswordHint")}</p>

        {params.sent ? (
          <p className="mt-4 rounded-xl bg-accent/10 px-3 py-2 text-sm text-foreground">
            {t(locale, "forgotPasswordSent")}
          </p>
        ) : (
          <>
            {params.error && (
              <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {params.error === "captcha"
                  ? t(locale, "loginCaptchaError")
                  : params.error === "notfound"
                    ? t(locale, "forgotPasswordNotFound")
                    : t(locale, "loginErrorGeneric")}
              </p>
            )}
            <form action={requestPasswordReset} className="mt-6 space-y-4">
              <div>
                <Label htmlFor="email">{t(locale, "email")}</Label>
                <Input id="email" name="email" type="email" required autoComplete="email" />
              </div>
              {turnstileSiteKey && <TurnstileWidget siteKey={turnstileSiteKey} />}
              <LoginSubmit
                gated={Boolean(turnstileSiteKey)}
                label={t(locale, "forgotPasswordSubmit")}
                waiting={t(locale, "loginVerifying")}
              />
            </form>
          </>
        )}

        <a
          href="/login"
          className="mt-4 block text-center text-sm text-muted-foreground underline"
        >
          {t(locale, "back")}
        </a>
      </div>
      {turnstileSiteKey && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js"
          strategy="afterInteractive"
        />
      )}
    </div>
  );
}
