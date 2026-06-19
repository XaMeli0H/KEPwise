import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { I18nProvider } from "@/lib/i18n/context";
import { resolveLocale } from "@/lib/i18n/messages";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");

  const supabase = await createClient();
  let unreadCount = 0;

  if (session.organization) {
    const { count } = await supabase
      .from("notifications")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", session.organization.id)
      .eq("is_read", false);
    unreadCount = count ?? 0;
  }

  const locale = resolveLocale(session.profile?.locale);
  const canSchedule = isAdmin(session) || hasModuleAccess(session, "scheduling");
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  const canMaintenance = isAdmin(session) || hasModuleAccess(session, "maintenance");
  const canClaims = isAdmin(session) || hasModuleAccess(session, "claims");
  const canCompliance = isAdmin(session) || hasModuleAccess(session, "compliance");

  return (
    <I18nProvider locale={locale}>
      <AppShell
        unreadCount={unreadCount}
        isAdmin={isAdmin(session)}
        canSchedule={canSchedule}
        canFuel={canFuel}
        canMaintenance={canMaintenance}
        canClaims={canClaims}
        canCompliance={canCompliance}
      >
        {children}
      </AppShell>
      <InstallPrompt />
    </I18nProvider>
  );
}
