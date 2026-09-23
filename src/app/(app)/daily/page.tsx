import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// «Tagesgeschäft» (по-русски «Операции») — один вход для ежедневных операций
// (решение 12.09), порядок как в подписи карточки «Операции»: Tourenplanung,
// Auto Check-up, Claims, Warenschaden. Claims уже работают, Warenschaden —
// отчёты о повреждении груза — планируется здесь же (до 23.09 раздел назывался
// UHB). Страница открыта любому участнику: Claims показываем только с правом, а
// описание того, что здесь строится, читают все.
export default async function DailyPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const canClaims = isAdmin(session) || hasModuleAccess(session, "claims");
  // Tourenplanung (135): читает тот, кто видит календарь отпусков.
  const canPlan = isAdmin(session) || hasModuleAccess(session, "scheduling");
  // Туры (решение 50): те же права, что были в «Сотрудниках» — «Отпуска» или «Кадры».
  const canTours =
    isAdmin(session) || hasModuleAccess(session, "scheduling") || hasModuleAccess(session, "hr");
  // Auto Check-up переехал сюда из «Инструментов» (13.09): это ежедневная операция.
  const canInspection =
    isAdmin(session) || hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "warenschadenPlanned") };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsDaily")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsDailyDesc")}</p>
      </div>

      {canPlan && <HubLink href="/tourenplanung" icon="calendar" title={t(locale, "tpTitle")} desc={t(locale, "tpDesc")} />}
      {/* Туры переехали сюда из «Сотрудников» (решение 50): создание, нормы
          километров и архив. Назначение тура на человека осталось в карточке. */}
      {canTours && <HubLink href="/daily/tours" icon="list" title={t(locale, "toursTitle")} desc={t(locale, "toursHubDesc")} />}
      {canInspection && <HubLink href="/inspection" icon="inspection" title={t(locale, "walkaround")} />}
      {canClaims && <HubLink href="/complaints" icon="package" title={t(locale, "claims")} />}
      <ComingSoonItem icon="file" title={t(locale, "toolsWarenschaden")} desc={t(locale, "toolsWarenschadenDesc")} {...soon} />

      <section className="rounded-2xl border border-dashed border-border p-4">
        <p className="mb-1 text-sm font-medium">{t(locale, "plannedTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "dailyIntro")}</p>
      </section>
    </div>
  );
}
