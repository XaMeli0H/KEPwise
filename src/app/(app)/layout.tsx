import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";
import { CanEditProvider } from "@/lib/auth/can-edit";
import { I18nProvider } from "@/lib/i18n/context";
import { resolveLocale, messagesFor } from "@/lib/i18n/messages";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");

  const locale = resolveLocale(session.profile?.locale);
  const canSchedule = isAdmin(session) || hasModuleAccess(session, "scheduling");
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  const canClaims = isAdmin(session) || hasModuleAccess(session, "claims");
  const canCompliance = isAdmin(session) || hasModuleAccess(session, "compliance");
  const canInspection =
    isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");

  // Права на РЕДАКТИРОВАНИЕ по модулям (для скрытия кнопок при «Просмотре»).
  const editMap = {
    fleet: canEditModule(session, "fleet"),
    fuel: canEditModule(session, "fuel"),
    maintenance: canEditModule(session, "maintenance"),
    claims: canEditModule(session, "claims"),
    inspection: canEditModule(session, "inspection") || canEditModule(session, "fleet"),
    hr: canEditModule(session, "hr") || canEditModule(session, "fleet"),
    scheduling: canEditModule(session, "scheduling") || canEditModule(session, "hr"),
    vehicleDocs: canEditModule(session, "fleet") || canEditModule(session, "maintenance"),
  };

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      <CanEditProvider value={editMap}>
      <AppShell
        isAdmin={isAdmin(session)}
        canSchedule={canSchedule}
        canFuel={canFuel}
        canClaims={canClaims}
        canCompliance={canCompliance}
        canInspection={canInspection}
        isPlatformAdmin={session.isPlatformAdmin}
        activeOrgName={session.isPlatformAdmin ? (session.organization?.name ?? null) : null}
      >
        {children}
      </AppShell>
      <InstallPrompt />
      </CanEditProvider>
    </I18nProvider>
  );
}
