// «Подключения»: внешние сервисы фирмы — телематика (KEPgeo) и ИИ-ассистент
// (выключатель и расход за месяц рядом, а не в разных концах ленты).
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { HubLink } from "@/components/ui/hub-link";
import { AiSwitch } from "@/components/settings/ai-switch";
import { AiUsageSection } from "@/components/settings/ai-usage-section";
import { SettingsShell } from "@/components/settings/settings-shell";
import { aiOrgEnabled } from "@/lib/ai/client";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { settingsAccess } from "@/lib/settings/sections";

export default async function SettingsConnectionsPage() {
  // Гард тот же, что у хаба и остальных разделов: нужна организация, а не членство.
  // Наблюдатель платформы без сессии поддержки видел эти блоки и на прежней странице;
  // гард строже увёл бы его на /login со ссылки, которую хаб ему показывает.
  const ctx = await getSessionContext();
  if (!ctx?.organization) redirect("/login");
  const session = ctx as OrgSessionContext;
  const locale = resolveLocale(session.profile?.locale);
  const a = settingsAccess(session);
  // Галочка ИИ — на компании (216).
  const aiEnabled = a.aiSwitch ? await aiOrgEnabled(session.company?.id ?? session.organization.id) : false;

  return (
    <SettingsShell session={session} locale={locale} active="connections">
      {a.telematics && <HubLink href="/settings/telematics" icon="gauge" title={t(locale, "telemTitle")} desc={t(locale, "telemDesc")} />}
      {a.aiSwitch && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t(locale, "aiSwitchTitle")}</p>
          {/* Поддержка видит, но не меняет. */}
          <AiSwitch enabled={aiEnabled} canChange={Boolean(session.membership)} />
        </section>
      )}
      {a.aiUsage && <AiUsageSection session={session} locale={locale} />}
    </SettingsShell>
  );
}
