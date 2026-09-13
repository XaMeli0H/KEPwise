import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// «Tagesgeschäft» (по-русски «Операции») — один вход для ежедневных операций
// (решение 12.09), порядок как в подписи карточки «Операции»: Tourenplanung,
// Auto Check-up, Claims, UHB. Claims уже работают, UHB — отчёты и журналы — планируется
// здесь же. Страница открыта любому участнику: Claims показываем только с
// правом, а описание того, что здесь строится, читают все.
export default async function DailyPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canClaims = isAdmin(session) || hasModuleAccess(session, "claims");
  // Tourenplanung (135): читает тот, кто видит календарь отпусков.
  const canPlan = isAdmin(session) || hasModuleAccess(session, "scheduling");
  // Auto Check-up переехал сюда из «Инструментов» (13.09): это ежедневная операция.
  const canInspection =
    isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "uhbPlanned") };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsDaily")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsDailyDesc")}</p>
      </div>

      {canPlan && <HubLink href="/tourenplanung" icon="calendar" title={t(locale, "tpTitle")} desc={t(locale, "tpDesc")} />}
      {canInspection && <HubLink href="/inspection" icon="inspection" title={t(locale, "walkaround")} />}
      {canClaims && <HubLink href="/complaints" icon="package" title={t(locale, "claims")} />}
      <ComingSoonItem icon="file" title={t(locale, "toolsUhb")} desc={t(locale, "toolsUhbDesc")} {...soon} />

      <section className="rounded-2xl border border-dashed border-border p-4">
        <p className="mb-1 text-sm font-medium">{t(locale, "plannedTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "dailyIntro")}</p>
      </section>
    </div>
  );
}
