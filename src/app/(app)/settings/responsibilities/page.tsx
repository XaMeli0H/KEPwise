import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { getMembers } from "@/lib/members/query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { responsibilityMap } from "@/lib/responsibilities/resolve";
import { ResponsibilitiesForm } from "@/components/team/responsibilities-form";
import { resolveLocale, t } from "@/lib/i18n/messages";

export default async function ResponsibilitiesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session)) redirect(homePath(session));

  const [members, rows] = await Promise.all([
    getMembers(session.organization.id),
    getResponsibilities(session.organization.id),
  ]);
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "responsibilities")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "responsibilitiesHint")}</p>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <ResponsibilitiesForm members={members} current={responsibilityMap(rows)} />
      </section>
    </div>
  );
}
