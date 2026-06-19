// src/app/(app)/settings/page.tsx
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ThemeSwitcher } from "@/components/layout/theme-switcher";
import { StyleSwitcher } from "@/components/layout/style-switcher";
import type { Theme, UiStyle } from "@/lib/actions/theme";

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const theme: Theme = session.profile?.theme === "light" ? "light" : "dark";
  const ps = session.profile?.ui_style;
  const uiStyle: UiStyle =
    ps === "liquid" || ps === "liquid_black" ? ps : "classic";

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "settings")}</h1>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "language")}</p>
        <LanguageSwitcher />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "theme")}</p>
        <ThemeSwitcher current={theme} />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "interfaceStyle")}</p>
        <StyleSwitcher current={uiStyle} />
      </section>
    </div>
  );
}
