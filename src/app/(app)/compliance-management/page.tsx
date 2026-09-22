import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";

// «Compliance requirements» (по-английски во всех локалях, кроме русской —
// «Требования по соблюдению законодательства и нормативов», решение владельца
// 13.09): вход в годовой инструктаж.
// Плитку «Защита данных» («в разработке») владелец убрал 22.09: инструктаж по
// защите данных уже лежит в библиотеке шаблонов, обещать его отдельным разделом
// больше нечего. Страница открыта любому участнику, вход в инструктажи — по праву.
export default async function ComplianceManagementPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canBriefings = isAdmin(session) || hasModuleAccess(session, "compliance");

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsComplianceMgmt")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsComplianceMgmtDesc")}</p>
      </div>

      {/* Без права раздела показываем ту же карточку, но без ссылки и с
          объяснением: живая ссылка обещала бы то, чего клик не даст. */}
      {canBriefings ? (
        <HubLink
          href="/compliance-management/briefings"
          icon="bulb"
          title={t(locale, "briefingsSection")}
          desc={t(locale, "toolsAnnualTrainingDesc")}
        />
      ) : (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "briefingsSection")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t(locale, "toolsAnnualTrainingDesc")}</p>
          <p className="mt-2 text-xs text-muted-foreground">{t(locale, "briefingsNeedRight")}</p>
        </div>
      )}
    </div>
  );
}
