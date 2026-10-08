// src/app/(app)/settings/page.tsx
import { AppIcon } from "@/components/ui/app-icon";
import { HubLink } from "@/components/ui/hub-link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, canSeeAiUsage, canEditModule, canWrite, hasModuleAccess, isDemoSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ThemeSwitcher } from "@/components/layout/theme-switcher";
import { StyleSwitcher } from "@/components/layout/style-switcher";
import { InspectionIntervalForm } from "@/components/settings/inspection-interval-form";
import { TimezoneForm } from "@/components/settings/timezone-form";
import { VacationWeekForm } from "@/components/settings/vacation-week-form";
import { OrgNameForm } from "@/components/settings/org-name-form";
import { SupportSection } from "@/components/settings/support-section";
import { AiSwitch } from "@/components/settings/ai-switch";
import { aiOrgEnabled } from "@/lib/ai/client";
import { PushSettingsSection } from "@/components/settings/push-settings-section";
import { pushPublicKey } from "@/lib/push/vapid-server";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/cookie";
import { AvvAcceptForm } from "@/components/settings/avv-accept-form";
import { AllScopeSettingsHint } from "@/components/settings/all-scope-settings-hint";
import { CredentialField } from "@/components/settings/credential-field";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { TwoFactorEnroll, TwoFactorManage } from "@/components/auth/two-factor";
import { changeOwnEmail } from "@/lib/actions/auth";
import { getUsageStatus, type OrgAiUsage } from "@/lib/ai/usage-server";
import { usagePercent } from "@/lib/ai/usage";
import type { Theme, UiStyle } from "@/lib/actions/theme";

// Журнал «Доступ провайдера к вашим данным» показывает клиенту ТОЛЬКО реальный
// доступ к его данным: вход в организацию, сессия поддержки, запрос доступа.
// Административные действия провайдера (лимиты, подписка, промокоды, ключи,
// настройки орг) к данным клиента не относятся и сюда НЕ попадают.
const DATA_ACCESS_ACTIONS = [
  "enter_org",
  "support_start",
  "support_end",
  "request_access",
  "chat_read",
  // Связка фирм (236): провайдер предлагает и рвёт её для обеих сторон — это действие
  // над данными клиента (передачи между его фирмами), и админ фирмы видит его в журнале.
  "propose_company_link",
  "dissolve_company_link",
];
const ACCESS_ACTION_KEY: Record<string, string> = {
  enter_org: "accessEnterOrg",
  support_start: "accessSupportStart",
  support_end: "accessSupportEnd",
  // Чат фирмы (202): каждый заход поддержки KEPwise в чат фирмы.
  chat_read: "accessChatRead",
  request_access: "accessRequestAccess",
  propose_company_link: "accessProposeCompanyLink",
  dissolve_company_link: "accessDissolveCompanyLink",
};

export default async function SettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const inDepot = Boolean(session.organization.parent_id);
  // «Все локации» (07.10): страница открыта, но только личные блоки (аккаунт,
  // 2FA, уведомления, язык, тема, стиль). Блоки фирмы и локации — про скрытую
  // активную локацию, и правка в общем виде всё равно закрыта; их подстраницы
  // ведут на «Выбери локацию». Чтения под них в общем виде тоже не делаем.
  const personalOnly = session.scope.all;
  // С 14.09 (145) у каждого раздела настроек своё выдаваемое право. Админ
  // по-прежнему видит всё — новый ключ его не отменяет, а дополняет.
  const can = (m: string) => isAdmin(session) || hasModuleAccess(session, m);
  const canOrg = can("org");
  // Просмотр настроек компании — не правка (B3): формы видны, но закрыты, и
  // одна строка объясняет почему. Подписку формы объясняют сами при сохранении.
  // Админ в режиме «только чтение» по подписке формы видит открытыми, как и
  // раньше: причину (подписка) форма называет при сохранении.
  const canEditOrg = canEditModule(session, "org") || (isAdmin(session) && !canWrite(session));

  // Read the active theme/style from cookies — the same source the root layout
  // renders from — so the highlighted button always matches what's on screen.
  const store = await cookies();
  const theme: Theme = store.get("kepwise-theme")?.value === "light" ? "light" : "dark";
  const sc = store.get("kepwise-style2")?.value;
  const uiStyle: UiStyle = sc === "liquid" || sc === "classic" ? sc : "liquid_black";

  // Использование ИИ за текущий месяц: видят владелец/админ и обладатели
  // права «Счётчик ИИ» (module_access.ai_usage = 'view'); при ошибке чтения
  // секция просто скрывается (fail-soft, гейт роута всё равно fail-closed).
  const showAiUsage = !personalOnly && canSeeAiUsage(session);
  let aiUsage: OrgAiUsage | null = null;
  if (showAiUsage) {
    try {
      aiUsage = await getUsageStatus(session.organization.id);
    } catch {
      aiUsage = null;
    }
  }

  // Прозрачность DSGVO: владелец/админ видит, когда и зачем провайдер заходил в его данные.
  const supabase = await createClient();

  // Расход по аккаунтам за текущий месяц (журнал ai_usage_events, RLS пускает
  // только админа/обладателя права): агрегируем по пользователю, имена — из
  // profiles, фолбэк — email (как на «Команда и права»).
  let usageByAccount: { name: string; tokens: number; count: number }[] = [];
  if (showAiUsage && aiUsage) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { data: events } = await supabase
      .from("ai_usage_events")
      .select("user_id, input_tokens, output_tokens")
      // Расход ИИ — на компании (128): события лежат на головной.
      .eq("organization_id", session.company?.id ?? session.organization.id)
      .gte("created_at", monthStart.toISOString());
    const agg = new Map<string, { tokens: number; count: number }>();
    for (const ev of events ?? []) {
      const key = (ev.user_id as string | null) ?? "unknown";
      const cur = agg.get(key) ?? { tokens: 0, count: 0 };
      cur.tokens += Number(ev.input_tokens) + Number(ev.output_tokens);
      cur.count += 1;
      agg.set(key, cur);
    }
    if (agg.size > 0) {
      const ids = [...agg.keys()].filter((id) => id !== "unknown");
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", ids);
      const nameById = new Map((profiles ?? []).map((p) => [p.id as string, p.full_name as string]));
      try {
        const { createAdminClient } = await import("@/lib/supabase/admin");
        const { emailsByUserIds } = await import("@/lib/auth/user-emails");
        // Почты ровно тех, кто без имени (M8): первая страница listUsers теряла людей.
        const nameless = ids.filter((id) => !nameById.get(id));
        const accounts = await emailsByUserIds(createAdminClient(), nameless);
        for (const [id, a] of accounts) nameById.set(id, a.email);
      } catch {
        // нет сервисного ключа — показываем без email-фолбэка
      }
      usageByAccount = [...agg.entries()]
        .map(([id, v]) => ({
          name: nameById.get(id) || t(locale, "teamMemberNoName"),
          tokens: v.tokens,
          count: v.count,
        }))
        .sort((a, b) => b.tokens - a.tokens);
    }
  }

  // 2FA: есть ли у пользователя подтверждённый аутентификатор. Той же волной —
  // свои устройства с push (203; RLS: только свои строки).
  // «Уведомления чата» по каждой фирме человека — выключатель только здесь
  // (решение владельца 28.09); `company_chat_reads` отдаёт по RLS лишь свои строки.
  // Публичное демо (212): аккаунт общий на всех посетителей — почту входа,
  // пароль, 2FA и push здесь не показываем (сервер их всё равно отклонит).
  const demo = isDemoSession(session);
  const pushKey = demo ? null : pushPublicKey();
  const [{ data: factors }, pushDevicesRes, chatMutesRes] = await Promise.all([
    demo ? Promise.resolve({ data: null }) : supabase.auth.mfa.listFactors(),
    pushKey
      ? supabase
          .from("push_subscriptions")
          .select("id, user_agent, created_at")
          .order("created_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: null }),
    pushKey && session.companies.length
      ? supabase
          .from("company_chat_reads")
          .select("organization_id, muted")
          .eq("user_id", session.userId)
          .in("organization_id", session.companies.map((c) => c.id))
          .limit(session.companies.length)
      : Promise.resolve({ data: null }),
  ]);
  const pushDevices = (pushDevicesRes.data ?? []) as { id: string; user_agent: string; created_at: string }[];
  const mutedCompanies = new Set(
    ((chatMutesRes.data ?? []) as { organization_id: string; muted: boolean }[])
      .filter((r) => r.muted)
      .map((r) => r.organization_id),
  );
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  const { data: accessLog } = !personalOnly && isAdmin(session)
    ? await supabase
        .from("platform_access_log")
        .select("action, reason, created_at")
        .eq("organization_id", session.organization.id)
        .in("action", DATA_ACCESS_ACTIONS)
        .order("created_at", { ascending: false })
        .limit(30)
    : { data: null };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "settings")}</h1>
      {demo ? (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "demoAccountLocked")}</p>
        </section>
      ) : (
        <>
          <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
            <CredentialField label={t(locale, "accountEmail")} type="email" initial={session.email} confirmPassword action={changeOwnEmail} />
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
        </>
      )}
      {pushKey && (
        <section id="push" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="chat" className="inline size-4 -translate-y-px" /> {t(locale, "pushSettingsTitle")}</p>
          <PushSettingsSection
            pushKey={pushKey}
            devices={pushDevices}
            thisDeviceId={store.get(PUSH_DEVICE_COOKIE)?.value ?? null}
            companies={session.companies.map((c) => ({ id: c.id, name: c.name, muted: mutedCompanies.has(c.id) }))}
          />
        </section>
      )}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "language")}</p>
        <LanguageSwitcher />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "theme")}</p>
        <ThemeSwitcher current={theme} locked={uiStyle === "liquid_black"} />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "interfaceStyle")}</p>
        <StyleSwitcher current={uiStyle} />
      </section>
      {/* Общий вид: блоки фирмы и локации скрыты — говорим где они (/qa 08.10, R2). */}
      {personalOnly && <AllScopeSettingsHint locale={locale} />}
      {!personalOnly && (
      <>
      {canOrg && !canEditOrg && (
        <p className="px-1 text-xs text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <fieldset disabled={!canEditOrg} className="contents">
      {canOrg && session.membership && session.organization.parent_id === null && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "orgName")}</p>
          <OrgNameForm value={session.organization.name} />
        </section>
      )}
      {canOrg && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "inspectionInterval")}</p>
          <InspectionIntervalForm value={session.organization.inspection_interval_months ?? 2} />
        </section>
      )}
      {canOrg && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t(locale, "timezone")}</p>
          <TimezoneForm value={session.organization.timezone ?? "Europe/Berlin"} />
        </section>
      )}
      {canOrg && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-1 text-sm font-medium">{t(locale, "vacationWeek")}</p>
          <p className="mb-2 text-xs text-muted-foreground">{t(locale, "vacationWeekHint")}</p>
          <VacationWeekForm value={session.company?.vacation_week ?? session.organization.vacation_week ?? "mon_fri"} />
        </section>
      )}
      </fieldset>
      {can("telematics") && (
        <HubLink
          href="/settings/telematics"
          icon="gauge"
          title={t(locale, "telemTitle")}
          desc={t(locale, "telemDesc")}
        />
      )}
      {/* Чек-лист приёма (145): свой вход, а не только ссылка внутри «Команды и
          прав» — та закрыта другим правом и 2FA, и кадровик с правом на
          чек-лист до экрана не доходил (B4). */}
      {can("onboarding") && (
        <HubLink
          href="/settings/onboarding"
          icon="users"
          title={t(locale, "onboardingSettings")}
          desc={t(locale, "onboardingSettingsDesc")}
        />
      )}
      {/* Подписка и счёт (142): клиент видит те же числа, что и мы в кабинете. */}
      {can("billing") && (
        <HubLink
          href="/settings/billing"
          icon="euro"
          title={t(locale, "billingMyTitle")}
          desc={t(locale, "billingMyDesc")}
        />
      )}
      {/* Депо (127): список площадок компании, создание, переименование. */}
      {can("depots") && session.company && (
        <HubLink
          href="/settings/depots"
          icon="grid"
          title={t(locale, "depots")}
          desc={t(locale, "depotsDesc")}
        />
      )}
      {/* Связанные фирмы (236): свойство головной фирмы, в локации раздела нет;
          видит владелец или админ, подтверждает и рвёт только владелец. */}
      {!inDepot && isAdmin(session) && session.company && (
        <HubLink
          href="/settings/linked"
          icon="swap"
          title={t(locale, "lnkTitle")}
          desc={t(locale, "lnkDesc")}
        />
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
                style={{
                  // Ширина — худший из двух лимитов (вызовы и токены), как и цвет:
                  // иначе при перерасходе токенов полоска красная, но не полная.
                  width: `${Math.max(
                    usagePercent(aiUsage.count, aiUsage.limit),
                    usagePercent(aiUsage.tokens, aiUsage.tokenLimit),
                  )}%`,
                }}
              />
            </span>
          </div>
          <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
            <AppIcon name="chart" className="inline size-3.5 -translate-y-px" /> {t(locale, "aiTokensMonth")}: {aiUsage.tokens.toLocaleString(locale)} /{" "}
            {aiUsage.tokenLimit.toLocaleString(locale)}
          </p>
          {usageByAccount.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer select-none text-xs font-medium text-accent">
                {t(locale, "aiUsageByAccount")} ▾
              </summary>
              <ul className="mt-2 space-y-1">
                {usageByAccount.map((row) => (
                  <li
                    key={row.name}
                    className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs"
                  >
                    <span className="min-w-0 truncate">{row.name}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {row.tokens.toLocaleString(locale)} ·{" "}
                      {tFormat(locale, "aiUsageRequests", { count: row.count })}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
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
      {/* Договор, доступ провайдера и его журнал — свойства компании (127):
          в депо их нет, только подсказка, где искать. */}
      {inDepot && session.depots.some((d) => d.isHead) && (
        <p className="rounded-2xl border border-dashed border-border p-4 text-xs text-muted-foreground">
          {t(locale, "depotNoticeSettingsHead")}
        </p>
      )}
      {!inDepot && isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t(locale, "aiSwitchTitle")}</p>
          {/* Галочка — на компании (216); поддержка видит, но не меняет. */}
          <AiSwitch
            enabled={await aiOrgEnabled(session.company?.id ?? session.organization.id)}
            canChange={Boolean(session.membership)}
          />
        </section>
      )}
      {!inDepot && (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-medium"><AppIcon name="support" className="inline size-4 -translate-y-px" /> {t(locale, "supportSectionTitle")}</p>
        <SupportSection
          orgId={session.organization.id}
          supportEnabled={session.organization.support_access_enabled ?? false}
          isAdmin={isAdmin(session)}
          ownAccount={Boolean(session.membership)}
        />
      </section>
      )}
      {!inDepot && isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="file" className="inline size-4 -translate-y-px" /> {t(locale, "dpaTitle")}</p>
          <AvvAcceptForm acceptedAt={session.organization.avv_accepted_at} />
        </section>
      )}
      {!inDepot && isAdmin(session) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-1 text-sm font-medium"><AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t(locale, "providerAccessTitle")}</p>
          <p className="mb-3 text-xs text-muted-foreground">{t(locale, "providerAccessHint")}</p>
          {accessLog && accessLog.length > 0 ? (
            (() => {
              const rows = accessLog.map((e, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {t(locale, ACCESS_ACTION_KEY[e.action] ?? e.action)}
                    {e.reason ? ` · ${e.reason}` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatDateTime(e.created_at, session.organization!.timezone, locale)}
                  </span>
                </li>
              ));
              return (
                <>
                  {/* Последние 5 — сразу, остальное свёрнуто. */}
                  <ul className="space-y-1 text-xs text-muted-foreground">{rows.slice(0, 5)}</ul>
                  {rows.length > 5 && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-xs font-medium text-accent">
                        {t(locale, "showMore")} ({rows.length - 5})
                      </summary>
                      <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">{rows.slice(5)}</ul>
                    </details>
                  )}
                </>
              );
            })()
          ) : (
            <p className="text-xs text-muted-foreground">{t(locale, "providerAccessNone")}</p>
          )}
        </section>
      )}
      </>
      )}
    </div>
  );
}
