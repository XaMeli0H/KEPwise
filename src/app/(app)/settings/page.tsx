// src/app/(app)/settings/page.tsx
import { AppIcon } from "@/components/ui/app-icon";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ThemeSwitcher } from "@/components/layout/theme-switcher";
import { StyleSwitcher } from "@/components/layout/style-switcher";
import { InspectionIntervalForm } from "@/components/settings/inspection-interval-form";
import { TimezoneForm } from "@/components/settings/timezone-form";
import { SupportSection } from "@/components/settings/support-section";
import { AvvAcceptForm } from "@/components/settings/avv-accept-form";
import { CredentialField } from "@/components/settings/credential-field";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { TwoFactorEnroll, TwoFactorManage } from "@/components/auth/two-factor";
import { changeOwnEmail } from "@/lib/actions/auth";
import { getUsageStatus, type OrgAiUsage } from "@/lib/ai/usage-server";
import { usagePercent } from "@/lib/ai/usage";
import type { Theme, UiStyle } from "@/lib/actions/theme";

// Коды действий журнала доступа → человекочитаемые ключи.
const ACCESS_ACTION_KEY: Record<string, string> = {
  enter_org: "accessEnterOrg",
  create_org: "accessCreateOrg",
  delete_org: "accessDeleteOrg",
  request_access: "accessRequestAccess",
};

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);

  // Read the active theme/style from cookies — the same source the root layout
  // renders from — so the highlighted button always matches what's on screen.
  const store = await cookies();
  const theme: Theme = store.get("kepwise-theme")?.value === "light" ? "light" : "dark";
  const sc = store.get("kepwise-style2")?.value;
  const uiStyle: UiStyle = sc === "liquid" || sc === "classic" ? sc : "liquid_black";

  // Использование ИИ за текущий месяц: показываем всем участникам; при ошибке
  // чтения секция просто скрывается (fail-soft, гейт роута всё равно fail-closed).
  let aiUsage: OrgAiUsage | null = null;
  try {
    aiUsage = await getUsageStatus(session.organization.id);
  } catch {
    aiUsage = null;
  }

  // Прозрачность DSGVO: владелец/админ видит, когда и зачем провайдер заходил в его данные.
  const supabase = await createClient();

  // 2FA: есть ли у пользователя подтверждённый аутентификатор
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  const { data: accessLog } = isAdmin(session)
    ? await supabase
        .from("platform_access_log")
        .select("action, reason, created_at")
        .eq("organization_id", session.organization.id)
        .order("created_at", { ascending: false })
        .limit(20)
    : { data: null };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "settings")}</h1>
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
        <CredentialField label={t(locale, "accountEmail")} type="email" initial={session.email} action={changeOwnEmail} />
        <ChangePasswordForm />
      </section>
      <section id="security" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium"><AppIcon name="lock" className="inline size-4 -translate-y-px" /> {t(locale, "securityTitle")}</p>
        {verifiedTotp ? (
          <TwoFactorManage factorId={verifiedTotp.id} />
        ) : (
          <TwoFactorEnroll hintKey="twoFaEnrollHintUser" />
        )}
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "language")}</p>
        <LanguageSwitcher />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "theme")}</p>
        <ThemeSwitcher current={theme} />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "interfaceStyle")}</p>
        <StyleSwitcher current={uiStyle} />
      </section>
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "inspectionInterval")}</p>
          <InspectionIntervalForm value={session.organization.inspection_interval_months ?? 2} />
        </section>
      )}
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "timezone")}</p>
          <TimezoneForm value={session.organization.timezone ?? "Europe/Berlin"} />
        </section>
      )}
      {aiUsage && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t(locale, "aiUsageTitle")}</p>
          <div className="flex items-center gap-3">
            <span className="text-sm tabular-nums">
              {aiUsage.count} / {aiUsage.limit}
            </span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
              <span
                className={`block h-full ${
                  aiUsage.status === "blocked"
                    ? "bg-danger"
                    : aiUsage.status === "warning"
                      ? "bg-warning"
                      : "bg-success"
                }`}
                style={{ width: `${usagePercent(aiUsage.count, aiUsage.limit)}%` }}
              />
            </span>
          </div>
          <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
            <AppIcon name="chart" className="inline size-3.5 -translate-y-px" /> {t(locale, "aiTokensMonth")}: {aiUsage.tokens.toLocaleString()} /{" "}
            {aiUsage.tokenLimit.toLocaleString()}
          </p>
          {aiUsage.status === "warning" && (
            <p className="mt-2 text-xs text-warning">
              {t(locale, "aiLimitWarning")
                .replace("{count}", String(aiUsage.count))
                .replace("{limit}", String(aiUsage.limit))}
            </p>
          )}
          {aiUsage.status === "blocked" && (
            <p className="mt-2 text-xs text-danger">{t(locale, "aiLimitReached")}</p>
          )}
        </section>
      )}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-medium"><AppIcon name="support" className="inline size-4 -translate-y-px" /> {t(locale, "supportSectionTitle")}</p>
        <SupportSection
          orgId={session.organization.id}
          supportEnabled={session.organization.support_access_enabled ?? false}
          isAdmin={isAdmin(session)}
        />
      </section>
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="file" className="inline size-4 -translate-y-px" /> {t(locale, "dpaTitle")}</p>
          <AvvAcceptForm acceptedAt={session.organization.avv_accepted_at} />
        </section>
      )}
      {isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-1 text-sm font-medium"><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t(locale, "providerAccessTitle")}</p>
          <p className="mb-3 text-xs text-muted-foreground">{t(locale, "providerAccessHint")}</p>
          {accessLog && accessLog.length > 0 ? (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {accessLog.map((e, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {t(locale, ACCESS_ACTION_KEY[e.action] ?? e.action)}
                    {e.reason ? ` · ${e.reason}` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatDateTime(e.created_at, session.organization!.timezone, locale)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t(locale, "providerAccessNone")}</p>
          )}
        </section>
      )}
    </div>
  );
}
