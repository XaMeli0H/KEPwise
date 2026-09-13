// src/lib/auth/platform-page.ts — общий гейт страниц кабинета (/platform/**).
//
// Тот же порядок, что у /platform: сессия → хост (кабинет живёт на админском
// хосте; на клиентском платформенному — ссылка, остальным 404) → роль → 2FA.
// Возвращает либо сессию с локалью, либо готовый экран (регистрация 2FA, ввод
// кода, ссылка на кабинет), который страница отдаёт как есть.

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { createElement } from "react";
import { adminHost, adminUrl, hostRule, requestHost } from "@/lib/auth/admin-host";
import { homePath } from "@/lib/auth/home";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { TwoFactorChallenge, TwoFactorEnroll } from "@/components/auth/two-factor";
import type { SessionContext } from "@/types/database";

type Gate =
  | { ok: true; session: SessionContext; locale: Locale }
  | { ok: false; screen: ReactNode };

function frame(locale: Locale, children: ReactNode): ReactNode {
  return createElement(
    "div",
    { className: "mx-auto max-w-md space-y-4" },
    createElement("h1", { className: "text-xl font-semibold" }, t(locale, "platform")),
    children,
  );
}

/** `path` — путь страницы для ссылки с клиентского хоста, например "/platform/stats". */
export async function requirePlatformPage(path: string): Promise<Gate> {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const admin = adminHost();
  if (hostRule(requestHost(await headers()), path, admin) === "platform-elsewhere") {
    if (!session.isPlatformAdmin) notFound();
    return {
      ok: false,
      screen: frame(
        locale,
        createElement(
          "div",
          { className: "space-y-3" },
          createElement("p", { className: "text-sm text-muted-foreground" }, tFormat(locale, "platformElsewhere", { host: admin ?? "" })),
          createElement(
            "a",
            {
              href: adminUrl(path, admin) ?? path,
              className: "inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700",
            },
            t(locale, "toCabinet"),
          ),
        ),
      ),
    };
  }
  if (!session.isPlatformAdmin) redirect(homePath(session));

  const supabase = await createClient();
  const [{ data: aal }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (!verifiedTotp) return { ok: false, screen: frame(locale, createElement(TwoFactorEnroll)) };
  if (aal?.currentLevel !== "aal2") {
    return { ok: false, screen: frame(locale, createElement(TwoFactorChallenge, { factorId: verifiedTotp.id })) };
  }
  return { ok: true, session, locale };
}
