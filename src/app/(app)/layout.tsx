import { HeadOnlyNote } from "@/components/locations/head-only-note";
import { closedSections } from "@/lib/locations/head-only-sections";
import { isPickScope, scopePickable, companyViewLabel } from "@/lib/auth/scope";
import { depotLabel } from "@/lib/auth/active-org";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, companyModuleLevel, hasAiAccess, hasAiConsent, isSecondFactorPending, isDemoSession } from "@/lib/auth/session";
import { AiConsentProvider } from "@/components/ai/ai-consent-provider";
import { createClient } from "@/lib/supabase/server";
import { supportRequestOrgIds } from "@/lib/auth/support-request";
import { MapkitPreload } from "@/components/maps/mapkit-preload";
import { AppShell } from "@/components/layout/app-shell";
import { BirthdayBanner } from "@/components/personnel/birthday-banner";
import { WhatsNewDialog } from "@/components/layout/whats-new-dialog";
import { shouldShowWhatsNew } from "@/lib/whats-new";
import { AnniversaryBanner } from "@/components/personnel/anniversary-banner";
import { anniversaryPeople, birthdayPeople, todayIso } from "@/lib/personnel/celebrations";
import { CanEditProvider } from "@/lib/auth/can-edit";
import { I18nProvider } from "@/lib/i18n/context";
import { resolveLocale, messagesFor, t, tFormat } from "@/lib/i18n/messages";
import { hiddenDepotLabel } from "@/lib/auth/place-switch";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { AvvGate } from "@/components/legal/avv-gate";
import { BillingBanner } from "@/components/layout/billing-banner";
import { SupportRequestBanner } from "@/components/layout/support-request-banner";
import { ChatLauncher } from "@/components/chat/chat-launcher";
import { NativeLockBoot } from "@/components/native/native-lock-boot";
import { NativePushBoot } from "@/components/push/native-push-boot";
import { NativePushCard } from "@/components/push/native-push-card";
import { apnsConfig } from "@/lib/push/apns-server";
import { aiOrgConfigured } from "@/lib/ai/client";
import { ReminderBell } from "@/components/layout/reminder-bell";
import { DownloadHost } from "@/components/download/download-host";
import { FileViewerHost } from "@/components/viewer/file-viewer-host";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { ActivityTracker } from "@/components/layout/activity-tracker";
import { StaleScopeReset } from "@/components/layout/stale-scope-reset";
import { NavProgress } from "@/components/layout/nav-progress";
import { LoadingWatchdog } from "@/components/layout/loading-watchdog";
import { AppearanceSync } from "@/components/layout/appearance-sync";
import { isDemoEmail } from "@/lib/demo/constants";
import { isMobileDevice, PAD_SCRIPT } from "@/lib/layout/desktop";
import { PadFlag } from "@/components/layout/pad-flag";
import {
  LEGACY_STYLE_COOKIE,
  LEGACY_THEME_COOKIE,
  LOOK_COOKIE,
  lookFromProfile,
  resolveLook,
  syncStep,
} from "@/lib/appearance/look";
import { Suspense } from "react";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  // Нет сессии — либо не вошёл, либо вошёл по паролю без кода 2FA (тогда
  // getSessionContext тоже отдаёт null, 28.09): второму — сразу экран кода.
  // Проверка только на этой ветке: у вошедшего она ничего не стоит оболочке.
  if (!session) redirect((await isSecondFactorPending()) ? "/login/2fa?next=/fleet" : "/login");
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
    // Согласие — свойство компании (L13, 27.09): у локации смотрим головную.
    !(session.company?.support_access_enabled ?? session.organization?.support_access_enabled);

  // Всё, что оболочке нужно до первого байта, — ОДНОЙ волной. До 12.09 шесть
  // независимых ожиданий шли по очереди, и каждая страница платила за них
  // сложением, а не максимумом; на облаке это сотни миллисекунд на ровном
  // месте. Колокольчика здесь нет нарочно — он стримится ниже.
  const [
    feedbackCountRes,
    lastEnterRes,
    supportRequestRes,
    peopleRes,
    assistantOn,
    kepgeoOn,
    requestHeaders,
  ] = await Promise.all([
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
          // Запрос лежит на компании (с 27.09) или, по-старому, на локации —
          // баннер находит его из любой своей локации фирмы.
          .in("organization_id", supportRequestOrgIds(session))
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Только сегодняшние именинники и юбиляры (193): раньше здесь на каждом
    // переходе читались все действующие сотрудники, и после 1000 PostgREST
    // молча обрезал список. Правами вызывающего — RLS employees как прежде.
    seesPeople && session.organization
      ? supabase.rpc("celebrations_today", { p_org: session.organization.id, p_today: orgToday })
      : Promise.resolve({ data: null }),
    session.organization && hasAiAccess(session)
      ? aiOrgConfigured(session.organization.id)
      : Promise.resolve(false),
    // Вкладка «KEPgeo» (179): у компании включён KEPgeo и у человека право на
    // карту. В той же волне — один лёгкий запрос, не ступень.
    session.organization && (isAdmin(session) || hasModuleAccess(session, "kepgeo"))
      ? kepgeoEnabledFor(session.company?.id ?? session.organization.id)
      : Promise.resolve(false),
    // Подсказка устройства для кнопки дашборда (спек 2026-10-12, § 8.1): заголовки
    // запроса, не база — в той же волне, без новой ступени.
    headers(),
  ]);

  // 2FA-гейт живёт в getSessionContext (28.09): сессия на aal1 при включённом
  // факторе — это null выше, и для страниц, и для действий, и для выгрузок.
  // Права разделов внутри «Инструментов» проверяет сама страница /tools;
  // шеллу нужен только доступ к топливу — от него зависит вкладка «Карты».
  const canFuel = isAdmin(session) || hasModuleAccess(session, "fuel");
  // «Сотрудники» и «Автопарк» тоже по праву: у роли «только топливо» обе
  // вкладки вели в петлю редиректов.
  const canEmployees = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "hr");
  const canFleet = isAdmin(session) || hasModuleAccess(session, "fleet");
  // Вкладка «Мастерская» показывалась всем, а четыре из пяти её пунктов молча
  // отскакивали назад у того, кто без права на модуль.
  // Мастерская общая на фирму: право в любой её локации открывает раздел (иначе мастер с
  // правом в другом депо заходил по ссылке, но вкладки не видел).
  const canWorkshop = isAdmin(session) || companyModuleLevel(session, "maintenance") !== null;
  // Решение владельца: у фирмы с KEPgeo вкладка карты встаёт вместо «Мастерской»,
  // а мастерская переезжает в «Инструменты» (спек 2026-09-25, решение 8).
  const canKepgeo = Boolean(kepgeoOn);
  // Кнопка дашборда: на компьютере (не мобильное по подсказке, ширина от xl) дашборд стоит
  // на странице — то же правило, что у колонки списка (listColumnShown) и обзора мастерской.
  const desktopHint = !isMobileDevice({
    chUaMobile: requestHeaders.get("sec-ch-ua-mobile"),
    userAgent: requestHeaders.get("user-agent"),
  });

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
  // База отдаёт уже отобранных по месяцу и дню; окончательно (29 февраля в
  // невисокосный год) решают birthdayPeople/anniversaryPeople.
  const people = (peopleRes.data ?? []) as {
    id: string;
    full_name: string;
    birth_date: string | null;
    employed_since: string | null;
  }[];
  const birthdayNames = birthdayPeople(people, orgToday).map((e) => e.full_name);
  const anniversaries = anniversaryPeople(people, orgToday).map(({ person, years }) => ({
    name: person.full_name,
    years,
  }));

  // Блокирующий экран при входе: владелец/админ должен принять Договор обработки данных (AVV)
  // до начала работы. Платформенного админа и обычных сотрудников не блокируем.
  const needsAvv =
    isAdmin(session) && !session.isPlatformAdmin && !(session.company?.avv_accepted_at ?? session.organization?.avv_accepted_at);

  // «Все локации» (07.10): колокольчик и ассистент всё ещё работают по скрытой
  // активной локации — называем её. Только из уже собранной сессии, без ожиданий.
  const hiddenDepot = hiddenDepotLabel(isPickScope(session), session.depots, session.organization?.id, t(locale, "depotHead"));
  const bellScopeNote = hiddenDepot ? tFormat(locale, "allLocByLocation", { name: hiddenDepot }) : null;
  const assistantScopeNote = hiddenDepot ? tFormat(locale, "allLocAssistantNote", { name: hiddenDepot }) : null;

  // Оформление (244): кука первой отрисовки против профиля — без нового запроса,
  // профиль уже в сессии. Что делать, решает syncStep; делает AppearanceSync.
  const store = await cookies();
  const appearanceStep = syncStep(
    resolveLook({
      look: store.get(LOOK_COOKIE)?.value,
      legacyTheme: store.get(LEGACY_THEME_COOKIE)?.value,
      legacyStyle: store.get(LEGACY_STYLE_COOKIE)?.value,
    }),
    // Демо-посетитель — общий аккаунт: его профиль не источник правды (actions/appearance.ts).
    session.profile && !isDemoEmail(session.email) ? lookFromProfile(session.profile.theme, session.profile.ui_style) : null,
  );

  // Ассистент (`assistantOn` считан выше): fail-soft — без ключа ИИ или без
  // права «ИИ-ассистент» (module_access.ai = 'none') виджет не рендерится.
  if (needsAvv) {
    return (
      <I18nProvider locale={locale} messages={messagesFor(locale)}>
        <AvvGate />
        {!isDemoEmail(session.email) && <NativeLockBoot />}
      </I18nProvider>
    );
  }

  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      <CanEditProvider value={editMap}>
      {/* Согласие на ИИ (272): значение из уже собранной сессии, без ожиданий; общий диалог
          монтирует сам провайдер — рядом с «Что нового», вне оболочки (position: fixed). */}
      <AiConsentProvider initial={hasAiConsent(session)}>
      <MapkitPreload enabled={canKepgeo} />
      {/* Планшет (iPad): метка data-pad на <html> до отрисовки оболочки — раскладка ПК в любой
          ориентации (вариант `lg:` в globals.css). Только здесь, не в корне: лендинг и вход
          остаются своей вёрсткой. */}
      <script dangerouslySetInnerHTML={{ __html: PAD_SCRIPT }} />
      <PadFlag />
      <AppShell
        canEmployees={canEmployees}
        canFleet={canFleet}
        canFuel={canFuel}
        canWorkshop={canWorkshop && !canKepgeo}
        canKepgeo={canKepgeo}
        // Чистое право, без «&& !canKepgeo»: фирма с KEPgeo тоже видит обзор мастерской (§ 8.3).
        canWorkshopDash={canWorkshop}
        desktopHint={desktopHint}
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
        companyId={session.company?.id ?? null}
        companies={session.companies}
        userId={session.userId}
        allEligible={scopePickable(session)}
        allActive={isPickScope(session)}
        headIsCompany={session.scope.eligible && session.depots.some((d) => d.isHead)}
        feedbackCount={feedbackCount}
        bellRow={
          // Тот же значок строкой меню на ПК (04.10): цифру оба берут из одного
          // хранилища вкладки, запрос — один (inFlight в reminder-bell.tsx).
          <ReminderBell
            variant="row"
            label={t(locale, "notifications")}
            cacheKey={`${session.userId}:${session.organization?.id ?? "none"}`}
            extra={supportRequest ? 1 : 0}
            scopeNote={bellScopeNote}
          />
        }
        bell={
          // Ожидающий запрос доступа — это уведомление: +1 к бейджу, чтобы
          // владелец не пропустил его (баннер ниже — на каждой странице).
          // Цифру значок спрашивает сам и не чаще раза в минуту (reminder-bell.tsx):
          // здесь движок напоминаний считался при каждом сохранении.
          <ReminderBell
            label={t(locale, "notifications")}
            cacheKey={`${session.userId}:${session.organization?.id ?? "none"}`}
            extra={supportRequest ? 1 : 0}
            scopeNote={bellScopeNote}
          />
        }
      >
        {/* Публичное демо (212): признак уже в сессии — без нового ожидания в оболочке. */}
        {session.organization?.is_demo && (
          <p className="mb-3 rounded-2xl border border-border bg-muted/50 px-4 py-2 text-center text-xs text-muted-foreground">
            {t(locale, "demoBanner")}
          </p>
        )}
        {/* Push в приложении KEPwise на iPhone (203): карточка первого экрана. Только
            участник фирмы, не демо, APNs на сервере включён — всё из уже собранной
            сессии и env, без ожиданий; остальное карточка проверяет сама на устройстве. */}
        <NativePushCard
          userId={session.userId}
          available={Boolean(session.membership) && !isDemoSession(session) && apnsConfig() !== null}
        />
        <BirthdayBanner names={birthdayNames} locale={locale} />
        <AnniversaryBanner people={anniversaries} today={orgToday} />
        {supportRequest && (
          <SupportRequestBanner
            requestId={supportRequest.id}
            reason={supportRequest.reason}
            createdAt={supportRequest.created_at}
            allScope={isPickScope(session)}
          />
        )}
        {session.billing && !session.isPlatformAdmin && (
          <BillingBanner billing={session.billing} canSeeBilling={isAdmin(session) || hasModuleAccess(session, "billing")} />
        )}
        {/* «Hauptstandort» = вся фирма (12.10): раздел по одной локации честно говорит, что
            показывает только головную, и ведёт в другие локации. Из уже собранной сессии. */}
        {session.scope.all && session.scope.viaHead && session.organization && (
          <HeadOnlyNote
            headName={companyViewLabel(session, t(locale, "depotHead"), t(locale, "allLocTitle"))}
            others={session.depots
              .filter((d) => !d.isHead)
              .map((d) => ({
                id: d.id,
                label: depotLabel(d, t(locale, "depotHead")),
                closed: closedSections(session.companyAccess?.[d.id]),
              }))}
          />
        )}
        {children}
      </AppShell>
      {/* «Что нового» — окном поверх экрана и только один раз (с 11.10; раньше — карточка
          сверху, которую не закрывали): живёт до «Понятно» или крестика. Стоит ВНЕ оболочки:
          внутри неё страница — свой слой, и `position: fixed` считался бы от него, а не от окна. */}
      {shouldShowWhatsNew(session.profile?.whats_new_seen) && <WhatsNewDialog locale={locale} />}
      {/* Кабинет без компании — установка PWA не предлагается: это не рабочее место водителя. */}
      {!(session.isPlatformAdmin && !session.organization) && <InstallPrompt />}
      {/* Скачивание файлов (02.10): на iPhone с экрана «Домой» файл уходит в меню
          «Поделиться», а не в просмотрщик без «назад». Клиентский, без ожиданий. */}
      <DownloadHost />
      {/* Просмотр документа на телефоне, планшете и в приложении (спек 2026-11-28 § 6.4):
          «назад» закрывает его, а не уводит страницу. Клиентский, без ожиданий; код
          просмотра и pdf.js грузятся при первом открытии. */}
      <FileViewerHost />
      {/* Нативный push (203): тихое обновление токена, тап по уведомлению, значок на
          иконке. Клиентский, без ожиданий; вне приложения ничего не делает. */}
      {session.organization && <NativePushBoot userId={session.userId} />}
      {/* Замок Face ID: включается после входа, «Выйти» с крышки завершает сессию. */}
      {!isDemoEmail(session.email) && <NativeLockBoot />}
      {/* Статистика активности (130): платформенные аккаунты и режим поддержки не считаем. */}
      <ActivityTracker enabled={!session.isPlatformAdmin && Boolean(session.organization)} />
      {/* Сторож зависшей загрузки (10.10): логотип висит 8 с — повтор, ещё 8 с —
          перезагрузка. Клиентский, без ожиданий; в журнал — только у фирм, как трекер. */}
      <LoadingWatchdog track={!session.isPlatformAdmin && Boolean(session.organization)} />
      <AppearanceSync step={appearanceStep} />
      {/* Протухшая метка «Все локации» (/qa 08.10, T2) — снять фоном, флаг из уже собранной сессии. */}
      {session.staleScope && <StaleScopeReset />}
      {/* useSearchParams требует границу Suspense; полоска не влияет на первый байт. */}
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>
      {/* Синяя кнопка: ассистент и чат фирмы (202). Только пропсы из уже
          собранной сессии — цифру непрочитанного кнопка спрашивает сама из
          браузера после гидратации, в оболочке нет ни одного нового ожидания. */}
      <ChatLauncher
        userId={session.userId}
        userKey={session.userId.slice(0, 8)}
        companyId={session.organization ? (session.company?.id ?? session.organization.id) : null}
        assistantOn={Boolean(assistantOn)}
        assistantScopeNote={assistantScopeNote}
        canRead={Boolean(session.membership) || session.supportMode}
        presence={Boolean(session.membership)}
      />
      </AiConsentProvider>
      </CanEditProvider>
    </I18nProvider>
  );
}
