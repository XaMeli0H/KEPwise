// Второй шаг входа: код из аутентификатора (для пользователей с включённой 2FA).
// Сессия уже есть (aal1) — без неё редирект на /login; без фактора — сразу дальше.
// Страница вне (app)-layout → i18n-провайдер поднимаем сами.
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { TwoFactorChallenge } from "@/components/auth/two-factor";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, resolveRequestLocale } from "@/lib/i18n/messages";

export default async function LoginTwoFaPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/fleet";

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
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
        <TwoFactorChallenge factorId={verifiedTotp.id} redirectTo={target} />
      </div>
    </I18nProvider>
  );
}
