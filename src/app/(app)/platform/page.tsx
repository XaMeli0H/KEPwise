import { emailsByUserIds, type AccountEmail } from "@/lib/auth/user-emails";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { adminHost, adminUrl, hostRule, requestHost } from "@/lib/auth/admin-host";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { prevMonth, type VehicleDay, type VehicleDayEvent } from "@/lib/billing/vehicle-days";
type VehicleDayRow = VehicleDay & { organization_id: string };
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { OrgRow } from "@/components/platform/org-row";
import { kepgeoKeyOrgs } from "@/lib/telematics/positions-query";
import { CreateOrgForm } from "@/components/platform/create-org-form";
import { IntegrationsSection } from "@/components/platform/integrations-section";
import { aiProvider } from "@/lib/ai/client";
import { AiModelsSection } from "@/components/platform/ai-models-section";
import { ReportsSection } from "@/components/platform/reports-section";
import { BriefingTemplatesSection } from "@/components/platform/briefing-templates-section";
import { CouponsSection } from "@/components/platform/coupons-section";
import { TwoFaResetSection } from "@/components/platform/two-fa-reset-section";
import { DemoSection } from "@/components/platform/demo-section";
import { CompanyLinksSection } from "@/components/platform/company-links-section";
import { ChatReportsSection } from "@/components/platform/chat-reports-section";
import { listAllCompanyLinks, type CompanyLinkAdminView } from "@/lib/actions/company-links";
import { readDemoStatus } from "@/lib/demo/login-server";
import { getFeatureModelSettings } from "@/lib/ai/feature-models";
import { markFeedbackHandled, listBriefingTemplates } from "@/lib/actions/platform";
import { getSecretStatuses, getOrgSecretMasks } from "@/lib/platform/secrets";
import { companySupportState } from "@/lib/platform/support-request";

// Коды действий журнала доступа → человекочитаемые ключи.
const ACCESS_ACTION_KEY: Record<string, string> = {
  enter_org: "accessEnterOrg",
  support_start: "accessSupportStart",
  support_end: "accessSupportEnd",
  // Чат фирмы (202): каждый заход поддержки KEPwise в чат фирмы.
  chat_read: "accessChatRead",
  // Жалобы на сообщения (274): платформа разобрала жалобу / удалила сообщение по ней.
  chat_report_handled: "accessChatReportHandled",
  chat_report_delete: "accessChatReportDelete",
  create_org: "accessCreateOrg",
  delete_org: "accessDeleteOrg",
  // Лимита по машинам больше нет (14.09), но записи в журнале доступа остались.
  set_limit: "accessSetLimit",
  set_carrier: "accessSetCarrier",
  // Связка фирм (236): платформа предлагает двум фирмам одного владельца связаться.
  propose_company_link: "accessProposeCompanyLink",
  dissolve_company_link: "accessDissolveCompanyLink",
  // Ставки минималки (232): действие без организации — ставка общая для всех фирм.
  minimum_wage_add: "accessMinimumWageAdd",
  minimum_wage_void: "accessMinimumWageVoid",
  set_ai_limit: "accessSetAiLimit",
  set_secret: "accessSetSecret",
  delete_secret: "accessDeleteSecret",
  set_org_secret: "accessSetOrgSecret",
  delete_org_secret: "accessDeleteOrgSecret",
  request_access: "accessRequestAccess",
  set_subscription: "accessSetSubscription",
  set_discount: "accessSetDiscount",
  create_coupon: "accessCreateCoupon",
  set_org_settings: "accessSetOrgSettings",
  add_charge: "accessAddCharge",
  // Библиотека материалов инструктажей (166): действие без организации —
  // бланк общий для всех фирм.
  upload_briefing_template: "accessUploadBriefingTemplate",
  // KEPgeo (180, этап H 26.09): подключение фирмы и хост-действия из /platform/kepgeo.
  kepgeo_enable: "accessKepgeoEnable",
  kepgeo_disable: "accessKepgeoDisable",
  kepgeo_replace: "accessKepgeoReplace",
  kepgeo_room_create: "accessKepgeoRoomCreate",
  kepgeo_room_link: "accessKepgeoRoomLink",
  kepgeo_room_unlink: "accessKepgeoRoomUnlink",
  kepgeo_rotate_key: "accessKepgeoRotateKey",
  kepgeo_room_limits: "accessKepgeoRoomLimits",
  kepgeo_tracker_register: "accessKepgeoTrackerRegister",
  kepgeo_tracker_assign: "accessKepgeoTrackerAssign",
  kepgeo_tracker_unassign: "accessKepgeoTrackerUnassign",
  kepgeo_tracker_plate: "accessKepgeoTrackerPlate",
  kepgeo_tracker_unblock: "accessKepgeoTrackerUnblock",
  kepgeo_tracker_delete: "accessKepgeoTrackerDelete",
  kepgeo_room_rename: "accessKepgeoRoomRename",
  // Сброс второго фактора поддержкой (platform-accounts.ts).
  two_fa_reset: "accessTwoFaReset",
  // Обнуление данных по топливу фирмы (resetFuelData) и его сбой.
  reset_fuel: "accessResetFuel",
  reset_fuel_failed: "accessResetFuelFailed",
  recompute_fuel_audit: "accessRecomputeFuelAudit",
};
import type { Organization, FeedbackMessage, Subscription, Coupon, SubscriptionCharge, MaCompanyProfile, ChatReport } from "@/types/database";

// «Demo jetzt neu aufbauen» (212) — server action этой страницы: сборка демо-компании
// занимает десятки секунд, дефолтного лимита функции не хватило бы.
export const maxDuration = 300;

export default async function PlatformPage() {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  // Кабинет живёт на админском хосте. На клиентском — обычным аккаунтам 404
  // (адреса как будто нет), платформенному — ссылка: адрес не прячем, он и так
  // виден в CT-журналах, а тупик для владельца ежедневный.
  const admin = adminHost();
  if (hostRule(requestHost(await headers()), "/platform", admin) === "platform-elsewhere") {
    if (!session.isPlatformAdmin) notFound();
    const locale = resolveLocale(session.profile?.locale);
    return (
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="page-title"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "platform")}</h1>
        <p className="text-sm text-muted-foreground">{tFormat(locale, "platformElsewhere", { host: admin ?? "" })}</p>
        <a
          href={adminUrl("/platform", admin) ?? "/platform"}
          className="inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
        >
          {t(locale, "toCabinet")}
        </a>
      </div>
    );
  }
  if (!session.isPlatformAdmin) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  const supabase = await createClient();

  // Второй фактор кабинет больше не требует (решение владельца 20.09). Это
  // самое дорогое место снятия: кабинет открывает данные всех фирм сразу —
  // решение записано в реестр, чтобы его не приняли за упущение.

  const periodMonth = `${new Date().toISOString().slice(0, 7)}-01`; // текущий UTC-месяц
  // Счёт по факту (01.10): нужен и прошлый месяц — итог к выставлению.
  // На месяц шире: границу считаем по UTC, а месяц — по поясу каждой компании.
  const billingFrom = `${prevMonth(prevMonth(new Date().toISOString().slice(0, 7)))}-01`;
  // Всё независимое — ОДНОЙ волной (L, 27.09): до этого после первой волны
  // шли ещё восемь ожиданий ступенями, и кабинет платил их сложением.
  const [
    [{ data: orgs }, { data: vrows }, { data: mrows }, { data: log }, { data: feedback }, { data: aiRows }, { data: ownMemberships }, { data: pendingReqs }, { data: subs }, { data: coupons }, { data: charges }, { data: maProfiles }, { data: vehicleDays }],
    [{ data: reports }, anthropicMasks, kepgeoKeys, telemConns, aiModelSettings, { data: owners }, secretStatuses, briefingTemplates, demoStatus, { data: dayEvents }, companyLinks, { data: chatReportRows }],
  ] = await Promise.all([Promise.all([
    supabase.from("organizations").select("*").order("created_at"),
    // Машины и участники ВСЕХ фирм — постранично. У одной фирмы их число
    // естественно ограничено, а кабинет читает все фирмы сразу: при тысяче
    // машин на всех PostgREST молча отдал бы первую тысячу, и счётчики фирм
    // врали бы со статусом 200 (найдено 25.09, запрос в pg_stat_statements).
    readAll<{ organization_id: string }>((from, to) =>
      supabase.from("vehicles").select("organization_id").eq("is_archived", false).order("id").range(from, to),
    ),
    readAll<{ organization_id: string; user_id: string }>((from, to) =>
      supabase
        .from("organization_members")
        .select("organization_id, user_id")
        .eq("is_active", true)
        .order("id")
        .range(from, to),
    ),
    supabase.from("platform_access_log").select("*").order("created_at", { ascending: false }).limit(15),
    supabase.from("feedback_messages").select("*").order("created_at", { ascending: false }).limit(30),
    supabase
      .from("ai_usage")
      .select("organization_id, conversation_count, input_tokens, output_tokens")
      .eq("period_month", periodMonth),
    // Собственные членства админа: для своей фирмы вход без причины/журнала.
    supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", session.userId)
      .eq("is_active", true),
    // Висящие запросы на наблюдение (fail-soft: до миграции 062 придёт ошибка → null).
    supabase.from("platform_access_requests").select("organization_id").eq("status", "pending"),
    // Подписки и купоны (fail-soft: до миграции 072 придёт ошибка → null).
    supabase.from("subscriptions").select("*"),
    supabase.from("coupons").select("*").order("created_at", { ascending: false }),
    // История списаний (fail-soft: до миграции 073 придёт ошибка → null).
    supabase.from("subscription_charges").select("*").order("charged_at", { ascending: false }),
    // Профили компаний Marktzugang (контакты/адрес) — admin-клиент: платформа читает все орги
    // (RLS требует членство+модуль compliance, чего у платформенного админа в чужой орге нет).
    createAdminClient().from("ma_company_profiles").select("*"),
    // Замеры парка за текущий месяц (142) — тоже admin-клиент: политика отдаёт
    // строки только админу самой компании, обычным клиентом здесь пусто без ошибки.
    readAll<VehicleDayRow>((from, to) =>
      createAdminClient()
        .from("organization_vehicle_days")
        .select("organization_id, day, live_count, recent_archived_count, counted, billable")
        .gte("day", billingFrom)
        .order("day")
        .range(from, to),
    ),
  ]), Promise.all([
    // Еженедельные отчёты (fail-soft: до миграции 068 придёт ошибка → null).
    supabase
      .from("platform_reports")
      .select("id, period_start, period_end, content_md, model, created_at")
      .order("period_start", { ascending: false })
      .limit(12),
    getOrgSecretMasks("ANTHROPIC_API_KEY"),
    // KEPgeo по фирмам (180): флаг, есть ли ключ, живо ли подключение — для кнопки в карточке.
    // «Ключ есть» — именно ключ KEPgeo в секрете, не логин Reveal; провайдер —
    // чтобы кнопка не перебивала чужую телематику молча (прогон 25.09).
    // Сервисным ключом: политика подключений — админ своей фирмы, и платформа
    // под своим аккаунтом видела бы только фирмы, где сама состоит (25.09:
    // Demo Nord выглядела «выключенной фирмой» при живом подключении).
    kepgeoKeyOrgs(),
    createAdminClient().from("telematics_connections").select("organization_id, provider, enabled"),
    // Версии ИИ по функциям — глобальная настройка платформы.
    getFeatureModelSettings(),
    // Владелец каждой компании (для хоста): owner member → auth-почта ниже.
    supabase.from("organization_members").select("organization_id, user_id").eq("is_owner", true),
    getSecretStatuses(),
    // Реестр общих материалов инструктажей (166). Ошибку не роняем на всю
    // страницу: кабинет нужен и без библиотеки (например, без сервисного ключа).
    listBriefingTemplates().catch(() => []),
    // Публичное демо (212): собрано ли и когда.
    readDemoStatus(),
    // Исключённые из счёта дни замера (213) — сервисным ключом, как и сами замеры.
    readAll<VehicleDayEvent & { organization_id: string }>((from, to) =>
      createAdminClient()
        .from("organization_vehicle_day_events")
        .select("organization_id, day, action, reason, created_at")
        .gte("day", billingFrom)
        .order("created_at")
        .range(from, to),
    ),
    // Связки фирм (236). Не роняем кабинет, пока миграция не применена в облаке.
    listAllCompanyLinks().catch((e) => {
      console.error("company_links (кабинет):", e instanceof Error ? e.message : e);
      return [] as CompanyLinkAdminView[];
    }),
    // Жалобы на сообщения чата (274) — сервисным ключом: снимок текста и
    // автора пользовательской сессии не выдаётся (колоночные права), а
    // платформа не участник чужих фирм. До миграции 274 — ошибка → null.
    createAdminClient()
      .from("company_chat_reports")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
  ])]);
  const subByOrg = new Map(
    ((subs as Subscription[] | null) ?? []).map((s) => [s.organization_id, s]),
  );
  const maByOrg = new Map(
    ((maProfiles as MaCompanyProfile[] | null) ?? []).map((p) => [p.organization_id, p]),
  );
  const chargesByOrg = new Map<string, SubscriptionCharge[]>();
  for (const c of (charges as SubscriptionCharge[] | null) ?? []) {
    const list = chargesByOrg.get(c.organization_id) ?? [];
    list.push(c);
    chargesByOrg.set(c.organization_id, list);
  }
  const ownOrgIds = new Set((ownMemberships ?? []).map((m) => m.organization_id as string));
  // Дерево: компания — карточка, её локации — внутри неё (127).
  // Публичное демо (212) — не клиент: ни в счётчиках, ни в списке фирм его нет,
  // у него своя секция ниже (статус и «пересобрать сейчас»).
  const demoOrgIds = new Set(((orgs as Organization[] | null) ?? []).filter((o) => o.is_demo).map((o) => o.id));
  const allOrgs = ((orgs as Organization[] | null) ?? []).filter((o) => !o.is_demo);
  const heads = allOrgs.filter((o) => !o.parent_id);
  const depotsOf = new Map<string, Organization[]>();
  for (const o of allOrgs) {
    if (!o.parent_id) continue;
    depotsOf.set(o.parent_id, [...(depotsOf.get(o.parent_id) ?? []), o]);
  }
  // Замеры парка (142) за прошлый и текущий месяц — основание счёта по факту
  // (01.10). Месяц считается по поясу каждой компании внутри billingOverview.
  const daysByCompany = new Map<string, VehicleDayRow[]>();
  for (const d of (vehicleDays as VehicleDayRow[] | null) ?? []) {
    const list = daysByCompany.get(d.organization_id) ?? [];
    list.push(d);
    daysByCompany.set(d.organization_id, list);
  }
  const eventsByCompany = new Map<string, VehicleDayEvent[]>();
  for (const e of (dayEvents ?? []) as (VehicleDayEvent & { organization_id: string })[]) {
    const list = eventsByCompany.get(e.organization_id) ?? [];
    list.push(e);
    eventsByCompany.set(e.organization_id, list);
  }
  const couponById = new Map(((coupons as Coupon[] | null) ?? []).map((c) => [c.id, c]));
  const pendingReqOrgIds = new Set((pendingReqs ?? []).map((r) => r.organization_id as string));
  const feedbackRows = (feedback as FeedbackMessage[] | null) ?? [];
  // Вторая (последняя) волна: то, что зависит от первой — ссылки на фото
  // обращений и почты владельцев. Почты — по id (M8): первая страница
  // listUsers({ perPage: 1000 }) с ростом платформы теряла владельцев.
  const ownerIds = [...new Set(((owners ?? []) as { user_id: string }[]).map((o) => o.user_id))];
  const chatReports = (chatReportRows as ChatReport[] | null) ?? [];
  const reportMessageIds = [...new Set(chatReports.flatMap((r) => (r.message_id ? [r.message_id] : [])))];
  const reportPeopleIds = [
    ...new Set(chatReports.flatMap((r) => [r.reporter_id, r.author_id].filter((x): x is string => Boolean(x)))),
  ];
  const [photoUrls, ownerAccounts, aliveMessages, reportAccounts] = await Promise.all([
    getSignedUrls(STORAGE_BUCKETS.documents, feedbackRows.flatMap((f) => f.photo_paths)),
    (async () => {
      try {
        return await emailsByUserIds(createAdminClient(), ownerIds);
      } catch {
        /* без сервисного ключа email владельца не покажем */
        return new Map<string, AccountEmail>();
      }
    })(),
    // Живо ли сообщение каждой жалобы: стёртое сроком (message_id null) или уже
    // удалённое — без кнопки «Удалить сообщение». Запрос упал — null: живыми
    // считаются все с message_id (кнопку удаления не прячем; функция базы сама
    // ответит «уже удалено»).
    reportMessageIds.length
      ? createAdminClient()
          .from("company_chat_messages")
          .select("id")
          .in("id", reportMessageIds)
          .is("deleted_at", null)
          .limit(50)
          .then(({ data, error }): Set<string> | null => {
            if (error) {
              console.error("[platform/chat-reports] alive:", error.message);
              return null;
            }
            return new Set(((data ?? []) as { id: string }[]).map((m) => m.id));
          })
      : Promise.resolve<Set<string> | null>(new Set<string>()),
    (async () => {
      try {
        return await emailsByUserIds(createAdminClient(), reportPeopleIds);
      } catch {
        return new Map<string, AccountEmail>();
      }
    })(),
  ]);

  const count = (rows: { organization_id: string }[] | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.organization_id, (m.get(r.organization_id) ?? 0) + 1);
    return m;
  };
  const vCount = count(vrows);
  const mCount = count(mrows);
  const companyVehicles = new Map<string, number>();
  for (const o of allOrgs) {
    const headId = o.parent_id ?? o.id;
    companyVehicles.set(headId, (companyVehicles.get(headId) ?? 0) + (vCount.get(o.id) ?? 0));
  }
  // Люди по компании — уникальные аккаунты по всем депо (владелец и админы
  // скопированы в каждое, считать их k раз нельзя).
  const headOf = new Map(allOrgs.map((o) => [o.id, o.parent_id ?? o.id]));
  const companyUsers = new Map<string, Set<string>>();
  for (const m of (mrows ?? []) as { organization_id: string; user_id?: string }[]) {
    const headId = headOf.get(m.organization_id) ?? m.organization_id;
    const set = companyUsers.get(headId) ?? new Set<string>();
    if (m.user_id) set.add(m.user_id);
    companyUsers.set(headId, set);
  }
  const aiUsageByOrg = new Map(
    (aiRows ?? []).map((r) => [
      r.organization_id as string,
      {
        count: (r.conversation_count as number) ?? 0,
        inputTokens: Number(r.input_tokens ?? 0),
        outputTokens: Number(r.output_tokens ?? 0),
      },
    ]),
  );
  const kepgeoConnected = new Set(
    (telemConns.data ?? []).filter((c) => c.provider === "kepgeo" && c.enabled).map((c) => c.organization_id as string),
  );
  const telemProvider = new Map((telemConns.data ?? []).map((c) => [c.organization_id as string, c.provider as string]));
  const orgName = new Map((orgs as Organization[] | null)?.map((o) => [o.id, o.name]) ?? []);

  // Жалобы (274): вход в чат фирмы — тем же правилом, что «Войти» в карточке
  // (OrgRow): своя фирма или согласие на доступ у головной организации.
  const orgById = new Map(((orgs as Organization[] | null) ?? []).map((o) => [o.id, o]));
  const reportOrgIds = [...new Set(chatReports.map((r) => r.organization_id))];
  const reportSupportOpen = Object.fromEntries(
    reportOrgIds.map((id) => {
      const o = orgById.get(id);
      const head = o?.parent_id ? orgById.get(o.parent_id) : o;
      const { supportEnabled } = companySupportState({
        headSupportEnabled: head?.support_access_enabled,
        companyOrgIds: [id],
        pendingOrgIds: pendingReqOrgIds,
      });
      return [id, ownOrgIds.has(id) || supportEnabled];
    }),
  );

  // Email владельца каждой компании (для хоста).
  const ownerEmailByOrg = new Map<string, string>();
  for (const o of owners ?? []) {
    ownerEmailByOrg.set(o.organization_id as string, ownerAccounts.get(o.user_id as string)?.email ?? "");
  }

  return (
    <div className="space-y-4">
      <h1 className="page-title"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "platform")}</h1>

      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        {[
          { n: allOrgs.length, k: "platformOrgsCount" },
          { n: (mrows ?? []).filter((m) => !demoOrgIds.has(m.organization_id)).length, k: "platformAccountsCount" },
          {
            n: (aiRows ?? []).filter((r) => !demoOrgIds.has(r.organization_id as string)).reduce(
              (s, r) => s + Number(r.input_tokens ?? 0) + Number(r.output_tokens ?? 0),
              0,
            ),
            k: "platformAiTokensMonth",
          },
        ].map(({ n, k }) => (
          <div key={k} className="rounded-xl bg-card p-3 shadow-sm">
            <p className="font-semibold tabular-nums">{n.toLocaleString(locale)}</p>
            <p className="text-muted-foreground">{t(locale, k)}</p>
          </div>
        ))}
      </div>

      <CreateOrgForm />

      {/* Режим ЕС (216): ключи Anthropic в нём не используются — карточки ниже не обманывают. */}
      {aiProvider() === "bedrock" && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">{t(locale, "platformAiBedrockNote")}</p>
      )}
      <IntegrationsSection statuses={secretStatuses} />

      <AiModelsSection settings={aiModelSettings} />

      <CouponsSection coupons={(coupons as Coupon[] | null) ?? []} locale={locale} />

      {/* Потерян телефон при 2FA: владелец, человек из двух фирм, провайдер (U1). */}
      <TwoFaResetSection />

      <ReportsSection reports={reports ?? []} />

      <BriefingTemplatesSection templates={briefingTemplates} />

      <DemoSection ready={Boolean(demoStatus.orgId)} resetAt={demoStatus.resetAt} timezone="Europe/Berlin" />

      <CompanyLinksSection
        companies={heads.map((h) => ({ id: h.id, name: h.name }))}
        links={companyLinks}
        timezone="Europe/Berlin"
      />

      <div>
        <p className="mb-2 text-sm font-medium">{t(locale, "allOrganizations")}</p>
        <div className="space-y-2">
          {/* Компания — карточка, локации (127) — внутри неё; машины компании — сумма по локациям. */}
          {heads.map((head) => {
            const row = (o: Organization, depotOfName: string | null) => (
              <OrgRow
                key={o.id}
                org={o}
                depotOf={depotOfName}
                depots={
                  depotOfName
                    ? null
                    : (depotsOf.get(o.id) ?? []).map((d) => row(d, o.name))
                }
                {...companySupportState({
                  headSupportEnabled: head.support_access_enabled,
                  companyOrgIds: [head.id, ...(depotsOf.get(head.id) ?? []).map((d) => d.id)],
                  pendingOrgIds: pendingReqOrgIds,
                })}
                vehicles={depotOfName ? (vCount.get(o.id) ?? 0) : (companyVehicles.get(o.id) ?? 0)}
                members={depotOfName ? (mCount.get(o.id) ?? 0) : (companyUsers.get(o.id)?.size ?? 0)}
                aiUsed={aiUsageByOrg.get(o.id)?.count ?? 0}
                aiTokens={{
                  input: aiUsageByOrg.get(o.id)?.inputTokens ?? 0,
                  output: aiUsageByOrg.get(o.id)?.outputTokens ?? 0,
                }}
                anthropicKeyMask={anthropicMasks.get(o.id) ?? null}
                kepgeo={
                  depotOfName
                    ? null
                    : {
                        enabled: Boolean(o.kepgeo_enabled),
                        hasKey: kepgeoKeys.has(o.id),
                        connected: kepgeoConnected.has(o.id),
                        provider: telemProvider.get(o.id) ?? null,
                      }
                }
                ownerEmail={ownerEmailByOrg.get(o.id) ?? ""}
                isActive={o.id === session.organization?.id}
                isOwnOrg={ownOrgIds.has(o.id)}
                subscription={subByOrg.get(o.id) ?? null}
                billing={
                  depotOfName
                    ? null
                    : {
                        days: daysByCompany.get(o.id) ?? [],
                        events: eventsByCompany.get(o.id) ?? [],
                        coupon: (() => {
                          const id = subByOrg.get(o.id)?.coupon_id;
                          const c = id ? couponById.get(id) : null;
                          return c ? { kind: c.kind, value: c.value, applies_to: c.applies_to, active: c.active, code: c.code } : null;
                        })(),
                        today: todayIn(o.timezone),
                        tz: o.timezone ?? null,
                        // Первый день фирмы: дни до него — не пропуск замера (qa 01.10).
                        since: o.created_at ? todayIn(o.timezone, new Date(o.created_at)) : null,
                      }
                }
                maProfile={maByOrg.get(o.id) ?? null}
                charges={chargesByOrg.get(o.id) ?? []}
                locale={locale}
              />
            );
            return row(head, null);
          })}
        </div>
      </div>

      <details className="rounded-2xl bg-card p-4 shadow-sm" open>
        <summary className="cursor-pointer text-sm font-medium">{t(locale, "feedbackInbox")}</summary>
        {feedbackRows.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">{t(locale, "feedbackEmpty")}</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {[...feedbackRows]
              .sort((a, b) => (a.handled === b.handled ? 0 : a.handled ? 1 : -1))
              .map((f) => (
                <li
                  key={f.id}
                  className={`space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0 ${f.handled ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {f.kind === "problem" ? <AppIcon name="wrench" className="inline size-3.5 -translate-y-px" /> : <AppIcon name="bulb" className="inline size-3.5 -translate-y-px" />} {orgName.get(f.organization_id) ?? "—"}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatDateTime(f.created_at, session.organization?.timezone, locale)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm">{f.message}</p>
                  {f.photo_paths.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {f.photo_paths.map((p) => {
                        const url = photoUrls.get(p);
                        return url ? (
                          <a key={p} href={url} target="_blank" rel="noopener noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={url} alt="" className="h-14 w-14 rounded-lg object-cover" />
                          </a>
                        ) : null;
                      })}
                    </div>
                  )}
                  <form
                    action={async () => {
                      "use server";
                      await markFeedbackHandled(f.id, !f.handled);
                    }}
                  >
                    <button type="submit" className="text-xs text-accent hover:underline">
                      {f.handled ? t(locale, "handledDone") : t(locale, "markHandled")}
                    </button>
                  </form>
                </li>
              ))}
          </ul>
        )}
      </details>

      <ChatReportsSection
        reports={chatReports.map((r) => ({
          ...r,
          messageAlive: Boolean(r.message_id && (aliveMessages === null || aliveMessages.has(r.message_id))),
        }))}
        orgNames={Object.fromEntries(reportOrgIds.map((id) => [id, orgName.get(id) ?? "—"]))}
        emails={Object.fromEntries(
          reportPeopleIds.flatMap((id) => {
            const email = reportAccounts.get(id)?.email;
            return email ? [[id, email]] : [];
          }),
        )}
        supportOpen={reportSupportOpen}
        demoOrgIds={reportOrgIds.filter((id) => demoOrgIds.has(id))}
        timezoneByOrg={Object.fromEntries(reportOrgIds.map((id) => [id, orgById.get(id)?.timezone]))}
        timezone={session.organization?.timezone}
      />

      {log && log.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-medium">{t(locale, "platformAccessLog")}</summary>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {log.map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <span>
                  {t(locale, ACCESS_ACTION_KEY[e.action] ?? e.action)}
                  {e.organization_id ? ` · ${orgName.get(e.organization_id) ?? "—"}` : ""}
                  {e.reason ? ` · ${e.reason}` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{formatDateTime(e.created_at, session.organization?.timezone, locale)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
