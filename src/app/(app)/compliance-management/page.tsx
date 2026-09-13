import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// «Compliance requirements» (по-английски во всех локалях, кроме русской —
// «Требования по соблюдению законодательства и нормативов», решение владельца
// 13.09): один вход для защиты данных и годового инструктажа.
// Оба блока пока в разработке; страница открыта любому участнику — описание того,
// что здесь строится, читают все.
export default async function ComplianceManagementPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "comingSoonNote") };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsComplianceMgmt")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsComplianceMgmtDesc")}</p>
      </div>

      <ComingSoonItem icon="lock" title={t(locale, "toolsDatenschutz")} desc={t(locale, "toolsDatenschutzDesc")} {...soon} />
      <ComingSoonItem icon="bulb" title={t(locale, "toolsAnnualTraining")} desc={t(locale, "toolsAnnualTrainingDesc")} {...soon} />

      <section className="rounded-2xl border border-dashed border-border p-4">
        <p className="mb-1 text-sm font-medium">{t(locale, "plannedTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "complianceMgmtIntro")}</p>
      </section>
    </div>
  );
}
