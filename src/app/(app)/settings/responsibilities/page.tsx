import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, canWrite, getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { getMembers } from "@/lib/members/query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { responsibilityMap } from "@/lib/responsibilities/resolve";
import { ResponsibilitiesForm } from "@/components/team/responsibilities-form";
import { resolveLocale, t } from "@/lib/i18n/messages";

export default async function ResponsibilitiesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "responsibilities")) redirect(homePath(session));

  const [members, rows] = await Promise.all([
    getMembers(session.organization.id),
    getResponsibilities(session.organization.id),
  ]);
  const locale = resolveLocale(session.profile?.locale);
  const readOnly = !canWrite(session);
  // Просмотр — видно, кто за что отвечает, но не переназначить (B3).
  const canEdit = !readOnly && canEditModule(session, "responsibilities");

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "responsibilities")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "responsibilitiesHint")}</p>
      {readOnly ? (
        <p className="mb-3 rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      ) : (
        !canEdit && <p className="mb-3 text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <ResponsibilitiesForm members={members} current={responsibilityMap(rows)} canEdit={canEdit} />
      </section>
    </div>
  );
}
