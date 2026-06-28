// src/app/(app)/settings/page.tsx
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ThemeSwitcher } from "@/components/layout/theme-switcher";
import { StyleSwitcher } from "@/components/layout/style-switcher";
import { InspectionIntervalForm } from "@/components/settings/inspection-interval-form";
import { TimezoneForm } from "@/components/settings/timezone-form";
import { CredentialField } from "@/components/settings/credential-field";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { changeOwnEmail } from "@/lib/actions/auth";
import type { Theme, UiStyle } from "@/lib/actions/theme";

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);

  // Read the active theme/style from cookies — the same source the root layout
  // renders from — so the highlighted button always matches what's on screen.
  const store = await cookies();
  const theme: Theme = store.get("kepwise-theme")?.value === "light" ? "light" : "dark";
  const sc = store.get("kepwise-style2")?.value;
  const uiStyle: UiStyle = sc === "liquid" || sc === "classic" ? sc : "liquid_black";

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "settings")}</h1>
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
        <CredentialField label={t(locale, "accountEmail")} type="email" initial={session.email} action={changeOwnEmail} />
        <ChangePasswordForm />
      </section>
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
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "inspectionInterval")}</p>
          <InspectionIntervalForm value={session.organization.inspection_interval_months ?? 2} />
        </section>
      )}
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "timezone")}</p>
          <TimezoneForm value={session.organization.timezone ?? "Europe/Berlin"} />
        </section>
      )}
    </div>
  );
}
