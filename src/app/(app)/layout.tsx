import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, hasAiAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { BirthdayBanner } from "@/components/personnel/birthday-banner";
import { WhatsNewBanner } from "@/components/layout/whats-new-banner";
import { shouldShowWhatsNew } from "@/lib/whats-new";
import { AnniversaryBanner } from "@/components/personnel/anniversary-banner";
import { anniversaryPeople, birthdayPeople, todayIso } from "@/lib/personnel/celebrations";
import { CanEditProvider } from "@/lib/auth/can-edit";
import { I18nProvider } from "@/lib/i18n/context";
import { resolveLocale, messagesFor, t } from "@/lib/i18n/messages";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { AvvGate } from "@/components/legal/avv-gate";
import { BillingBanner } from "@/components/layout/billing-banner";
import { SupportRequestBanner } from "@/components/layout/support-request-banner";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { ReminderBell } from "@/components/layout/reminder-bell";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { ActivityTracker } from "@/components/layout/activity-tracker";
import { NavProgress } from "@/components/layout/nav-progress";
import { Suspense } from "react";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  // На админском хосте живёт только платформа. Прерываем здесь, а не на /login:
  // приглашение и сброс пароля ставят сессию без формы входа.
  if (!session.isPlatformAdmin && isAdminHost(requestHost(await headers()), adminHost())) redirect("/not-here");

  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgToday = todayIso(session.organization?.timezone ?? null);
  const seesPeople =
    Boolean(session.organization) &&
    (isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet"));
  const asksSupport =
    Boolean(session.organization) &&
    !session.isPlatformAdmin &&
    Boolean(session.membership) &&
    Boolean(session.membership?.is_owner || session.membership?.module_access?.admin === "edit") &&
    !session.organization?.support_access_enabled;

  // Всё, что оболочке нужно до первого байта, — ОДНОЙ волной. До 12.09 шесть
  // независимых ожиданий шли по очереди, и каждая страница платила за них
  // сложением, а не максимумом; на облаке это сотни миллисекунд на ровном
  // месте. Колокольчика здесь нет нарочно — он стримится ниже.
  const [
    { data: aal },
    feedbackCountRes,
    lastEnterRes,
    supportRequestRes,
    peopleRes,
    assistantOn,
    kepgeoOn,
  ] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    session.isPlatformAdmin
      ? supabase.from("feedback_messages").select("id", { count: "exact", head: true }).eq("handled", false)
      : Promise.resolve({ count: 0 }),
    session.observerMode && session.organization
      ? supabase
          .from("platform_access_log")
          .select("reason")
          .eq("admin_user_id", session.userId)
          .eq("organization_id", session.organization.id)
          .eq("action", "enter_org")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    asksSupport && session.organization
      ? supabase
          .from("platform_access_requests")
          .select("id, reason, created_at")
          .eq("organization_id", session.organization.id)
          .eq("status", "pending")
          .maybeSingle()
      : Promise.resolve({ data: null }),
    seesPeople && session.organization
      ? supabase
          .from("employees")
          .select("id, full_name, birth_date, employed_since")
          .eq("organization_id", session.organization.id)
          .is("archived_at", null)
      : Promise.resolve({ data: null }),
    session.organization && hasAiAccess(session)
      ? orgSecretConfigured(session.organization.id, "ANTHROPIC_API_KEY")
      : Promise.resolve(false),
    // Вкладка «KEPgeo» (179): у компании включён KEPgeo и у человека право на
    // карту. В той же волне — один лёгкий запрос, не ступень.
    session.organization && (isAdmin(session) || hasModuleAccess(session, "kepgeo"))
      ? kepgeoEnabledFor(session.company?.id ?? session.organization.id)
      : Promise.resolve(false),
  ]);

  // 2FA-гейт: у пользователя включён аутентификатор, но код в этой сессии не
  // введён (aal1) — пропуск челленджа не должен открывать приложение.
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect("/login/2fa?next=/fleet");
  }
  // Права разделов внутри «Инструментов» проверяет сама страница /tools;
  // шеллу нужен только доступ к топливу — от него зависит вкладка «Карты».
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  // «Сотрудники» и «Автопарк» тоже по праву: у роли «только топливо» обе
  // вкладки вели в петлю редиректов.
  const canEmployees = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "hr");
  const canFleet = isAdmin(session) || hasModuleAccess(session, "fleet");
  // Вкладка «Мастерская» показывалась всем, а четыре из пяти её пунктов молча
  // отскакивали назад у того, кто без права на модуль.
  const canWorkshop = isAdmin(session) || hasModuleAccess(session, "maintenance");
  // Решение владельца: у фирмы с KEPgeo вкладка карты встаёт вместо «Мастерской»,
  // а мастерская переезжает в «Инструменты» (спек 2026-09-25, решение 8).
  const canKepgeo = Boolean(kepgeoOn);

  // Права на РЕДАКТИРОВАНИЕ по модулям (для скрытия кнопок при «Просмотре»).
  const editMap = {
    fleet: canEditModule(session, "fleet"),
    fuel: canEditModule(session, "fuel"),
    maintenance: canEditModule(session, "maintenance"),
    claims: canEditModule(session, "claims"),
    inspection: canEditModule(session, "inspection") || canEditModule(session, "fleet"),
    hr: canEditModule(session, "hr") || canEditModule(session, "fleet"),
    scheduling: canEditModule(session, "scheduling") || canEditModule(session, "hr"),
    vehicleDocs: canEditModule(session, "fleet") || canEditModule(session, "maintenance"),
  };

  // Счётчик необработанных обращений/идей — только для платформенного админа.
  const feedbackCount = ("count" in feedbackCountRes ? feedbackCountRes.count : 0) ?? 0;

  // Наблюдатель: причина последнего входа в организацию — префилл причины
  // режима поддержки (обычно совпадает; RLS "platform admin reads access log").
  const lastEnterReason = ((lastEnterRes.data as { reason?: string | null } | null)?.reason as string | null) ?? "";

  // Запрос поддержки на наблюдение: баннер только реальному владельцу/админу
  // клиента (не платформенному оператору) и только пока согласие выключено.
  // Fail-soft: до применения миграции 062 запрос вернёт ошибку → без баннера.
  const supportRequest =
    (supportRequestRes.data as { id: string; reason: string; created_at: string } | null) ?? null;

  // Именинники: плашка видна на любом экране, поэтому список читаем в оболочке.
  // Видят её только те, кому вообще открыт раздел сотрудников.
  const people = peopleRes.data ?? [];
  const birthdayNames = birthdayPeople(people, orgToday).map((e) => e.full_name);
  const anniversaries = anniversaryPeople(people, orgToday).map(({ person, years }) => ({
    name: person.full_name,
    years,
  }));

  // Блокирующий экран при входе: владелец/админ должен принять Договор обработки данных (AVV)
  // до начала работы. Платформенного админа и обычных сотрудников не блокируем.
  const needsAvv =
    isAdmin(session) && !session.isPlatformAdmin && !(session.company?.avv_accepted_at ?? session.organization?.avv_accepted_at);

  // Ассистент (`assistantOn` считан выше): fail-soft — без ключа ИИ или без
  // права «ИИ-ассистент» (module_access.ai = 'none') виджет не рендерится.
  if (needsAvv) {
    return (
      <I18nProvider locale={locale} messages={messagesFor(locale)}>
        <AvvGate />
      </I18nProvider>
    );
  }

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      <CanEditProvider value={editMap}>
      <AppShell
        canEmployees={canEmployees}
        canFleet={canFleet}
        canFuel={canFuel}
        canWorkshop={canWorkshop && !canKepgeo}
        canKepgeo={canKepgeo}
        isPlatformAdmin={session.isPlatformAdmin}
        activeOrgName={session.isPlatformAdmin ? (session.organization?.name ?? null) : null}
        observerMode={session.observerMode}
        supportMode={session.supportMode}
        supportExpiresAt={session.supportExpiresAt}
        activeOrgId={session.organization?.id ?? null}
        supportAccessEnabled={session.company?.support_access_enabled ?? session.organization?.support_access_enabled ?? false}
        supportReasonPrefill={lastEnterReason}
        depots={session.depots}
        companyName={session.company?.name ?? session.organization?.name ?? null}
        companies={session.companies}
        feedbackCount={feedbackCount}
        bell={
          // Ожидающий запрос доступа — это уведомление: +1 к бейджу, чтобы
          // владелец не пропустил его (баннер ниже — на каждой странице).
          // Цифру значок спрашивает сам и не чаще раза в минуту (reminder-bell.tsx):
          // здесь движок напоминаний считался при каждом сохранении.
          <ReminderBell
            label={t(locale, "notifications")}
            cacheKey={`${session.userId}:${session.organization?.id ?? "none"}`}
            extra={supportRequest ? 1 : 0}
          />
        }
      >
        {/* Первой строкой и только один раз: заметка о новом важнее праздников,
            но живёт до первого крестика. */}
        {shouldShowWhatsNew(session.profile?.whats_new_seen) && (
          <WhatsNewBanner locale={locale} />
        )}
        <BirthdayBanner names={birthdayNames} locale={locale} />
        <AnniversaryBanner people={anniversaries} today={orgToday} />
        {supportRequest && (
          <SupportRequestBanner
            requestId={supportRequest.id}
            reason={supportRequest.reason}
            createdAt={supportRequest.created_at}
          />
        )}
        {session.billing && !session.isPlatformAdmin && <BillingBanner billing={session.billing} />}
        {children}
      </AppShell>
      {/* Кабинет без компании — установка PWA не предлагается: это не рабочее место водителя. */}
      {!(session.isPlatformAdmin && !session.organization) && <InstallPrompt />}
      {/* Статистика активности (130): платформенные аккаунты и режим поддержки не считаем. */}
      <ActivityTracker enabled={!session.isPlatformAdmin && Boolean(session.organization)} />
      {/* useSearchParams требует границу Suspense; полоска не влияет на первый байт. */}
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>
      {assistantOn && <AssistantWidget userKey={session.userId.slice(0, 8)} />}
      </CanEditProvider>
    </I18nProvider>
  );
}
