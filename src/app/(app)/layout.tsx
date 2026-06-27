import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";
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

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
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
    </I18nProvider>
  );
}
