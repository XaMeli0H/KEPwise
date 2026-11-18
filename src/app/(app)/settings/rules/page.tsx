// «Параметры фирмы»: как фирма ведёт дела — периодичность осмотров, счёт дней отпуска
// (право «Настройки компании») и чек-лист приёма (своё право «Онбординг»).
import { redirect } from "next/navigation";
import { HubLink } from "@/components/ui/hub-link";
import { InspectionIntervalForm } from "@/components/settings/inspection-interval-form";
import { SettingsShell } from "@/components/settings/settings-shell";
import { VacationWeekForm } from "@/components/settings/vacation-week-form";
import { WarenschadenRulesForm } from "@/components/settings/warenschaden-rules-form";
import { canEditModule, canWrite, getSessionContext, hasModuleEditRight, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { orgEditState } from "@/lib/settings/org-edit";
import { settingsAccess } from "@/lib/settings/sections";

export default async function SettingsRulesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const a = settingsAccess(session);
  // Просмотр — не правка (B3); админ при «только чтение» по подписке видит формы открытыми.
  // Сотрудник с правом при «только чтение» — отдельная строка про подписку, не «нет прав».
  const editState = orgEditState({
    canEdit: canEditModule(session, "org"),
    hasRight: hasModuleEditRight(session, "org"),
    isAdmin: isAdmin(session),
    canWrite: canWrite(session),
  });
  const canEditOrg = editState === "edit";
  // Правила Warenschaden — настройка компании, задаётся только в головной организации:
  // крон и действия берут её у головной для всех депо, значение в депо не действовало бы.
  const isHeadOrg = !session.company || session.company.id === session.organization.id;
  const rulesOrg = session.company ?? session.organization;

  return (
    <SettingsShell session={session} locale={locale} active="rules">
      {a.org && editState !== "edit" && (
        <p className="px-1 text-xs text-muted-foreground">
          {t(locale, editState === "subscription" ? "billingReadOnlyBanner" : "errNoRightsHere")}
        </p>
      )}
      {a.org && (
        <fieldset disabled={!canEditOrg} className="contents">
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium">{t(locale, "inspectionInterval")}</p>
            <InspectionIntervalForm value={session.organization.inspection_interval_months ?? 2} />
          </section>
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-1 text-sm font-medium">{t(locale, "vacationWeek")}</p>
            <p className="mb-2 text-xs text-muted-foreground">{t(locale, "vacationWeekHint")}</p>
            <VacationWeekForm value={session.company?.vacation_week ?? session.organization.vacation_week ?? "mon_fri"} />
          </section>
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium">{t(locale, "uhbRulesTitle")}</p>
            {isHeadOrg ? (
              <WarenschadenRulesForm
                faultRequired={rulesOrg.warenschaden_fault_required ?? true}
                expectDays={rulesOrg.warenschaden_expect_days ?? 60}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t(locale, "uhbRulesHeadOnly")}</p>
            )}
          </section>
        </fieldset>
      )}
      {/* Чек-лист приёма (145): свой вход — кадровик с правом на чек-лист без «Команды
          и прав» до экрана иначе не доходил (B4). */}
      {a.onboarding && (
        <HubLink href="/settings/onboarding" icon="users" title={t(locale, "onboardingSettings")} desc={t(locale, "onboardingSettingsDesc")} />
      )}
    </SettingsShell>
  );
}
