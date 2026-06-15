// src/app/(app)/settings/page.tsx
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { LanguageSwitcher } from "@/components/layout/language-switcher";

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "settings")}</h1>
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "language")}</p>
        <LanguageSwitcher />
      </section>
    </div>
  );
}
