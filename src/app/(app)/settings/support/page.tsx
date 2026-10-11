// «Поддержка и доступ»: написать в поддержку (каждому), договор обработки данных и журнал
// доступа провайдера (админу). Всё это — свойства компании (127): в депо их нет, только
// подсказка, где искать.
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { AvvAcceptForm } from "@/components/settings/avv-accept-form";
import { ProviderAccessLog } from "@/components/settings/provider-access-log";
import { SettingsShell } from "@/components/settings/settings-shell";
import { SupportSection } from "@/components/settings/support-section";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { settingsAccess } from "@/lib/settings/sections";

export default async function SettingsSupportPage() {
  // Гард тот же, что у хаба и остальных разделов: нужна организация, а не членство.
  // Наблюдатель платформы без сессии поддержки видел эти блоки и на прежней странице;
  // гард строже увёл бы его на /login со ссылки, которую хаб ему показывает.
  const ctx = await getSessionContext();
  if (!ctx?.organization) redirect("/login");
  const session = ctx as OrgSessionContext;
  const locale = resolveLocale(session.profile?.locale);
  const a = settingsAccess(session);

  return (
    <SettingsShell session={session} locale={locale} active="support">
      {a.depotNotice && (
        <p className="rounded-2xl border border-dashed border-border p-4 text-xs text-muted-foreground">
          {t(locale, "depotNoticeSettingsHead")}
        </p>
      )}
      {a.supportBlock && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-3 text-sm font-medium"><AppIcon name="support" className="inline size-4 -translate-y-px" /> {t(locale, "supportSectionTitle")}</p>
          <SupportSection
            orgId={session.organization.id}
            supportEnabled={session.organization.support_access_enabled ?? false}
            isAdmin={a.admin}
            ownAccount={Boolean(session.membership)}
          />
        </section>
      )}
      {a.headAdmin && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="file" className="inline size-4 -translate-y-px" /> {t(locale, "dpaTitle")}</p>
          <AvvAcceptForm acceptedAt={session.organization.avv_accepted_at} />
        </section>
      )}
      {a.headAdmin && <ProviderAccessLog session={session} locale={locale} />}
    </SettingsShell>
  );
}
