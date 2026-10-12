// src/app/(app)/settings/page.tsx — «Настройки»: список разделов (11.10; до этого — одна
// лента из 19 блоков). Сами блоки живут на страницах разделов; раздел показан, только
// если человеку в нём доступен хотя бы один пункт (`settingsSections`).
import { isPickScope } from "@/lib/auth/scope";
import { redirect } from "next/navigation";
import { HubLink } from "@/components/ui/hub-link";
import { AllScopeSettingsHint } from "@/components/settings/all-scope-settings-hint";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { settingsSections } from "@/lib/settings/sections";

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  // «Все локации» (07.10): только личное — остальные разделы про скрытую активную локацию.
  const personalOnly = isPickScope(session);
  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "settings")}</h1>
      <div className="grid gap-3 lg:grid-cols-2">
        {settingsSections(session).map((s) => (
          <HubLink key={s.key} href={s.href} icon={s.icon} title={t(locale, s.titleKey)} desc={t(locale, s.descKey)} />
        ))}
      </div>
      {/* Общий вид: разделы фирмы и локации скрыты — говорим где они (/qa 08.10, R2). */}
      {personalOnly && <AllScopeSettingsHint locale={locale} />}
    </div>
  );
}
