import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, hasAiAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/layout/app-shell";
import { BirthdayBanner } from "@/components/personnel/birthday-banner";
import { WhatsNewBanner } from "@/components/layout/whats-new-banner";
import { shouldShowWhatsNew } from "@/lib/whats-new";
import { AnniversaryBanner } from "@/components/personnel/anniversary-banner";
import { anniversaryPeople, birthdayPeople, todayIso } from "@/lib/personnel/celebrations";
import { RouteProgress } from "@/components/layout/route-progress";
import { CanEditProvider } from "@/lib/auth/can-edit";
import { I18nProvider } from "@/lib/i18n/context";
import { resolveLocale, messagesFor } from "@/lib/i18n/messages";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { AvvGate } from "@/components/legal/avv-gate";
import { BillingBanner } from "@/components/layout/billing-banner";
import { SupportRequestBanner } from "@/components/layout/support-request-banner";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { routedReminders } from "@/lib/reminders/personal";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");

  // 2FA-гейт: у пользователя включён аутентификатор, но код в этой сессии не
  // введён (aal1) — пропуск челленджа не должен открывать приложение.
  {
    const supabase = await createClient();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      redirect("/login/2fa?next=/fleet");
    }
  }

  const locale = resolveLocale(session.profile?.locale);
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
  let feedbackCount = 0;
  if (session.isPlatformAdmin) {
    const supabase = await createClient();
    const { count } = await supabase
      .from("feedback_messages")
      .select("id", { count: "exact", head: true })
      .eq("handled", false);
    feedbackCount = count ?? 0;
  }

  // Наблюдатель: причина последнего входа в организацию — префилл причины
  // режима поддержки (обычно совпадает; RLS "platform admin reads access log").
  let lastEnterReason = "";
  if (session.observerMode && session.organization) {
    const supabase = await createClient();
    const { data: lastEnter } = await supabase
      .from("platform_access_log")
      .select("reason")
      .eq("admin_user_id", session.userId)
      .eq("organization_id", session.organization.id)
      .eq("action", "enter_org")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    lastEnterReason = (lastEnter?.reason as string | null) ?? "";
  }

  // Бейдж на колокольчике: персональные напоминания зрителя (+1, если 2FA не
  // настроена — на /reminders это отдельная строка). Fail-soft: ошибка = без цифры.
  let reminderCount = 0;
  try {
    const { reminders, has2fa } = await routedReminders(session);
    reminderCount = reminders.length + (has2fa ? 0 : 1);
  } catch {
    /* бейдж не критичен */
  }

  // Запрос поддержки на наблюдение: баннер только реальному владельцу/админу
  // клиента (не платформенному оператору) и только пока согласие выключено.
  // Fail-soft: до применения миграции 062 запрос вернёт ошибку → без баннера.
  let supportRequest: { id: string; reason: string; created_at: string } | null = null;
  if (
    session.organization &&
    !session.isPlatformAdmin &&
    session.membership &&
    (session.membership.is_owner || session.membership.module_access?.admin === "edit") &&
    !session.organization.support_access_enabled
  ) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("platform_access_requests")
      .select("id, reason, created_at")
      .eq("organization_id", session.organization.id)
      .eq("status", "pending")
      .maybeSingle();
    supportRequest = (data as { id: string; reason: string; created_at: string } | null) ?? null;
  }
  // Ожидающий запрос доступа — это уведомление: подсвечиваем счётчиком в колокольчике,
  // чтобы владелец не пропустил его (баннер ниже показывается на каждой странице).
  if (supportRequest) reminderCount += 1;

  // Именинники: плашка видна на любом экране, поэтому список читаем в оболочке.
  // Видят её только те, кому вообще открыт раздел сотрудников.
  let birthdayNames: string[] = [];
  let anniversaries: { name: string; years: number }[] = [];
  const orgToday = todayIso(session.organization?.timezone ?? null);
  if (
    session.organization &&
    (isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet"))
  ) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("employees")
      .select("id, full_name, birth_date, employed_since")
      .eq("organization_id", session.organization.id)
      .is("archived_at", null);
    birthdayNames = birthdayPeople(data ?? [], orgToday).map((e) => e.full_name);
    anniversaries = anniversaryPeople(data ?? [], orgToday).map(({ person, years }) => ({
      name: person.full_name,
      years,
    }));
  }

  // Блокирующий экран при входе: владелец/админ должен принять Договор обработки данных (AVV)
  // до начала работы. Платформенного админа и обычных сотрудников не блокируем.
  const needsAvv =
    isAdmin(session) && !session.isPlatformAdmin && !session.organization?.avv_accepted_at;

  // Ассистент: fail-soft — без ключа ИИ или без права «ИИ-ассистент»
  // (module_access.ai = 'none') виджет просто не рендерится.
  const assistantOn =
    session.organization && hasAiAccess(session)
      ? await orgSecretConfigured(session.organization.id, "ANTHROPIC_API_KEY")
      : false;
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
        canWorkshop={canWorkshop}
        isPlatformAdmin={session.isPlatformAdmin}
        activeOrgName={session.isPlatformAdmin ? (session.organization?.name ?? null) : null}
        observerMode={session.observerMode}
        supportMode={session.supportMode}
        supportExpiresAt={session.supportExpiresAt}
        activeOrgId={session.organization?.id ?? null}
        supportAccessEnabled={session.organization?.support_access_enabled ?? false}
        supportReasonPrefill={lastEnterReason}
        feedbackCount={feedbackCount}
        reminderCount={reminderCount}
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
      <InstallPrompt />
      <RouteProgress />
      {assistantOn && <AssistantWidget userKey={session.userId.slice(0, 8)} />}
      </CanEditProvider>
    </I18nProvider>
  );
}
