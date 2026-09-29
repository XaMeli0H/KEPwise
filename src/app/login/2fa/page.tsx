// Второй шаг входа: код из аутентификатора (для пользователей с включённой 2FA).
// Сессия уже есть (aal1) — без неё редирект на /login; без фактора — сразу дальше.
// Страница вне (app)-layout → i18n-провайдер поднимаем сами.
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/safe-next";
import { TwoFactorChallenge } from "@/components/auth/two-factor";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, resolveRequestLocale, t } from "@/lib/i18n/messages";
import { signOut } from "@/lib/actions/auth";
import { demoRestart } from "@/lib/actions/demo-auth";
import { isDemoEmail } from "@/lib/demo/constants";

export default async function LoginTwoFaPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeNextPath(next);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: aal }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (!verifiedTotp || aal?.currentLevel === "aal2") redirect(target);

  const store = await cookies();
  // Публичное демо (212): код знает только тот посетитель, что включил 2FA на
  // общем аккаунте. Остальным — не тупик, а «начать демо заново»: кнопка демо
  // на /login снимет факторы и впустит.
  const demo = isDemoEmail(user.email);
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
        {demo && (
          <form action={demoRestart} className="mb-4 space-y-2 rounded-2xl bg-card p-4 text-center shadow-sm">
            <p className="text-sm text-muted-foreground">{t(locale, "demoTwoFaHint")}</p>
            <button
              type="submit"
              className="min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
            >
              {t(locale, "demoRestart")}
            </button>
          </form>
        )}
        <TwoFactorChallenge factorId={verifiedTotp.id} redirectTo={target} />
        {/* Без кода в приложение не пускаем (28.09) — значит, и /login ведёт
            сюда. Выход обязателен: иначе человек без телефона с кодом или
            чужой браузер застревают на этом экране. */}
        <form action={signOut} className="mt-4 text-center">
          <button type="submit" className="min-h-11 px-3 text-sm text-muted-foreground hover:underline">
            {t(locale, "logout")}
          </button>
        </form>
      </div>
    </I18nProvider>
  );
}
