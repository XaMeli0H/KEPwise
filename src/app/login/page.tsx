import { cookies, headers } from "next/headers";
import { homePath } from "@/lib/auth/home";
import { requestHost } from "@/lib/auth/admin-host";
import { redirect } from "next/navigation";
import Script from "next/script";
import { signIn, signOut } from "@/lib/actions/auth";
import { getSessionContext, isSecondFactorPending } from "@/lib/auth/session";
import { hasAuthCookie, loginLockDecision } from "@/lib/auth/login-lock";
import { safeNextPath } from "@/lib/auth/safe-next";
import { DemoSubmit, LoginSubmit } from "@/components/auth/login-submit";
import { demoSignIn } from "@/lib/actions/demo-auth";
import { demoReady } from "@/lib/demo/login-server";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";
import { NativePushSignedOut } from "@/components/push/native-push-boot";
import { NativeLockSignedOut } from "@/components/native/native-lock-signed-out";
import { BiometricLoginBlock } from "@/components/auth/biometric-login-block";
import { ForgetMapRegions } from "@/components/kepgeo/forget-map-regions";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { LoginConsents } from "@/components/auth/login-consents";
import { Input, Label } from "@/components/ui/input";
import { t, tFormat, resolveLocale, resolveRequestLocale, messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/context";
import { DeleteAccountButton } from "@/components/settings/delete-account-section";

// /login — единственная индексируемая «витрина» до появления лендинга, поэтому
// позиционирование в title живёт здесь (в app-разделах остаётся короткий «KEPwise»).
// Canonical схлопывает дубли от query-параметров (/login?next=…, /login?error=…).
export const metadata = {
  title: "KEPwise — Flottenmanagement für KEP-Dienstleister",
  description:
    "KEPwise: Fahrzeuge, Fahrer, Touren, Schäden und Werkstatt für KEP-Dienstleister — in einer App.",
  openGraph: {
    title: "KEPwise — Flottenmanagement für KEP-Dienstleister",
    description:
      "Fahrzeuge, Fahrer, Touren, Schäden und Werkstatt für KEP-Dienstleister — in einer App.",
  },
  alternates: { canonical: "/login" },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; demo?: string; notice?: string; signout?: string }>;
}) {
  const params = await searchParams;
  const signoutRequested = params.signout === "1";

  // Уже вошедшему форма не нужна: явный безопасный ?next= уважаем, иначе
  // платформенный админ без компании — в кабинет, остальные — в приложение
  // (гейт 2FA в (app)-layout отработает сам).
  // Юзер без организации (деактивированное членство) остаётся на /login — иначе
  // /login ↔ /fleet зациклятся (fleet без организации шлёт на /login); с 27.09
  // он видит не форму, а причину и кнопку «Выйти» (ниже).
  // Публичная страница спрашивает сессию только «вошёл ли человек». Сбой базы
  // (session_unavailable) здесь не повод для экрана ошибки — показываем форму входа, но не
  // как гостю: крышку замка приложения и сам замок такая страница не трогает (login-lock.ts).
  const read = await getSessionContext().then(
    (s) => ({ session: s, failed: false }),
    () => ({ session: null, failed: true }),
  );
  const session = read.session;
  // Один запрос на страницу: тот же ответ решает и крышку замка, и переход на экран кода
  const pending = !session && (await isSecondFactorPending().catch(() => false));
  const lock = loginLockDecision({
    read: read.failed ? "failed" : session ? "ok" : "none",
    pending,
    authCookie: hasAuthCookie((await cookies()).getAll()),
    signout: signoutRequested,
  });
  // «Выйти» на крышке замка приложения (Face ID): оболочка грузит /login?signout=1.
  // Вошедшего не уводим в приложение, а показываем форму выхода — её отправляет
  // `NativeLockSignedOut` (спек face-id-app-lock § 5.3). Так же при незаконченной 2FA, сбое
  // чтения сессии и куке сессии без самой сессии: выход сотрёт куки, и следом придёт гость.
  if (lock.signoutForm) {
    const outLocale = resolveLocale(session?.profile?.locale);
    return (
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
        <NativeLockSignedOut signout guest={false} />
        <div className="rounded-3xl bg-card p-6 shadow-sm">
          <KepwiseLogo size={36} />
          <form action={signOut} data-signout="" className="mt-6">
            <button
              type="submit"
              className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground"
            >
              {t(outLocale, "logout")}
            </button>
          </form>
        </div>
      </div>
    );
  }
  // Пароль введён, а код 2FA нет (28.09): сессии для приложения нет, но и форма
  // пароля ему не нужна — только экран кода, с тем же безопасным ?next=.
  if (pending) {
    const safeNext = params.next ? safeNextPath(params.next, "") || null : null;
    redirect(safeNext ? `/login/2fa?next=${encodeURIComponent(safeNext)}` : "/login/2fa");
  }
  // Вошёл, но ни одной активной фирмы (отключили во всех) — M6, 27.09. Раньше
  // тут молча показывалась пустая форма входа: человек вводил пароль снова,
  // попадал сюда же и думал, что сломан пароль. Говорим причину и даём выйти.
  if (session && !session.isPlatformAdmin && !session.organization) {
    const noAccessLocale = resolveLocale(session.profile?.locale);
    return (
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
        <div className="rounded-3xl bg-card p-6 shadow-sm">
          <KepwiseLogo size={36} />
          <h1 className="mt-4 text-lg font-semibold">{t(noAccessLocale, "loginNoAccessTitle")}</h1>
          <p role="alert" className="mt-2 break-words text-sm text-muted-foreground">
            {tFormat(noAccessLocale, "loginNoAccessBody", { email: session.email })}
          </p>
          <form action={signOut} data-signout="" className="mt-6">
            <button
              type="submit"
              className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground"
            >
              {t(noAccessLocale, "logout")}
            </button>
          </form>
          {/* Удалить аккаунт можно и отсюда (273): уволенному Профиль недоступен, а
              Datenschutz обещает удаление каждому. Членств нет — остаётся учётная запись. */}
          <div className="mt-6 border-t border-border pt-4">
            <p className="mb-3 text-sm text-muted-foreground">{t(noAccessLocale, "deleteAccountBody")}</p>
            <I18nProvider locale={noAccessLocale} messages={messagesFor(noAccessLocale)}>
              <DeleteAccountButton />
            </I18nProvider>
          </div>
        </div>
      </div>
    );
  }
  if (session) {
    const safeNext = params.next ? safeNextPath(params.next, "") || null : null;
    if (safeNext) redirect(safeNext);
    // Владелец на клиентском хосте едет сразу в кабинет на админском (хост в homePath).
    if (session.isPlatformAdmin || session.organization) redirect(homePath(session, requestHost(await headers())));
  }

  // No profile yet — use the explicit cookie choice, else the browser language.
  const store = await cookies();
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  // Cloudflare Turnstile: включается наличием публичного site key. Secret
  // хранится в Supabase (Auth → Attack Protection) — проверку делает Supabase.
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  // Публичное демо (212): кнопка видна, только когда демо собрано; по ссылке
  // /login?demo она главная и с пояснением.
  const showDemo = await demoReady();
  const demoHighlighted = showDemo && params.demo !== undefined;
  const demoButton = showDemo && (
    <DemoSubmit
      action={demoSignIn}
      gated={Boolean(turnstileSiteKey)}
      label={t(locale, "loginDemoButton")}
      waiting={t(locale, "loginVerifying")}
      highlighted={demoHighlighted}
    />
  );

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      {/* В приложении на iPhone (203): значок убрать; тап по уведомлению — вход с next. */}
      <NativePushSignedOut />
      {/* Замка на экране входа нет: гостю крышку снять, флаг выключить (Face ID, спек § 5.3).
          Сессия, может, жива (сбой чтения, кука) — не гость, крышку не трогаем (login-lock.ts). */}
      <NativeLockSignedOut signout={signoutRequested} guest={lock.guest} />
      {/* Последний регион карты KEPgeo не переживает выход (спек 16.10, § 5.2). */}
      <ForgetMapRegions />
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="sr-only">{t(locale, "appName")}</h1>
        {/* Логотип проигрывает анимацию один раз при открытии формы (поставка 13.09). */}
        <KepwiseLogo size={36} animate="once" />
        <p className="mt-2 text-sm text-muted-foreground">{t(locale, "tagline")}</p>

        {/* Ссылка «?demo», а демо ещё не собрано (первый выпуск, сбой ночного
            сброса): без этой строки человек видел обычную форму входа и гадал (QA 30.09). */}
        {!showDemo && params.demo !== undefined && !params.error && (
          <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{t(locale, "errDemoNotReady")}</p>
        )}
        {/* Нейтральная строка после удаления аккаунта (273): не ошибка, человек сделал это сам. */}
        {params.notice === "account_deleted" && !params.error && (
          <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
            {t(locale, "loginAccountDeletedNotice")}
          </p>
        )}
        {params.error && (
          <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
            {/* Коды маппим в локализованный текст; сырую строку Supabase не показываем. */}
            {params.error === "captcha"
              ? t(locale, "loginCaptchaError")
              : params.error === "too_many"
                ? t(locale, "loginErrorTooMany")
                : params.error === "demo_not_ready"
                ? t(locale, "errDemoNotReady")
                : params.error === "invalid_credentials"
                ? t(locale, "loginInvalidCredentials")
                : t(locale, "loginErrorGeneric")}
          </p>
        )}

        <form action={signIn} className="mt-6 flex flex-col gap-4">
          <input type="hidden" name="next" value={safeNextPath(params.next)} />
          <div>
            <Label htmlFor="email">{t(locale, "email")}</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div>
            <div className="flex items-baseline justify-between">
              <Label htmlFor="password">{t(locale, "password")}</Label>
              <a href="/login/forgot" className="text-xs text-muted-foreground underline">
                {t(locale, "forgotPasswordLink")}
              </a>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </div>
          {/* Face ID в приложении на iPhone: галочка «запомнить» и кнопка входа; вне приложения — пусто. */}
          <BiometricLoginBlock
            errorParam={params.error ?? null}
            signoutParam={signoutRequested}
            gated={Boolean(turnstileSiteKey)}
            locale={locale}
            messages={messagesFor(locale)}
          />
          {/* AVV — обязательна; ИИ — отдельная и необязательная (05.11). Обе запоминаются по почте. */}
          <LoginConsents
            avvLabel={
              <>
                {t(locale, "loginConsent")} (
                <a href="/legal/avv" target="_blank" className="underline">AVV</a>
                {" · "}
                <a href="/datenschutz" target="_blank" className="underline">{t(locale, "privacyShort")}</a>
                {" · "}
                <a href="/nutzungsbedingungen" target="_blank" className="underline">{t(locale, "termsShort")}</a>
                {" · "}
                <a href="/impressum" target="_blank" className="underline">Impressum</a>
                )
              </>
            }
            aiLabel={
              <>
                {t(locale, "loginAiConsent")}{" "}
                {/* Провайдера назвать обязательно (Apple 5.1.2(i), DSGVO: согласие — знать, кому
                    уходят данные), но второстепенно: серой припиской в скобках (владелец 05.11). */}
                <span className="text-[11px] opacity-70">{t(locale, "loginAiConsentNote")}</span>
              </>
            }
          />
          {turnstileSiteKey && <TurnstileWidget siteKey={turnstileSiteKey} />}
          <LoginSubmit
            gated={Boolean(turnstileSiteKey)}
            label={t(locale, "login")}
            waiting={t(locale, "loginVerifying")}
          />
          {/* Кнопка демо — в DOM после «Войти»: Enter в поле пароля отправляет
              форму первой кнопкой, и это должен быть обычный вход. По ссылке
              /login?demo блок поднимается наверх только визуально (order-first). */}
          {demoHighlighted ? (
            <div className="order-first space-y-2 rounded-2xl bg-muted/50 p-3">
              <p className="text-sm text-muted-foreground">{t(locale, "loginDemoHint")}</p>
              {demoButton}
            </div>
          ) : (
            demoButton
          )}
        </form>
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
