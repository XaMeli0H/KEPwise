import { cache } from "react";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { resolveRequestLocale } from "@/lib/i18n/messages";
import { deriveBillingContext, grandfatheredContext } from "@/lib/billing/access";
import { notifyBillingReadError } from "@/lib/billing/alert-server";
import type { BillingContext, CompanyInfo, Organization, OrganizationMember, SessionContext, Subscription } from "@/types/database";
import { companyIdOf, depotsFor, resolveActiveOrg, type DepotInfo } from "./active-org";
import { isPickScope, isStaleScope, resolveScope, SCOPE_COOKIE } from "./scope";
import { ActionError } from "@/lib/actions/action-error";
import { AI_CONSENT_COOKIE, effectiveConsentAt, parseConsentCookie } from "@/lib/ai/consent";
import { isDemoEmail } from "@/lib/demo/constants";

// Публичное демо (212): гарды по признаку организации — см. src/lib/demo/guard.ts.
export { isDemoSession, assertNotDemo } from "@/lib/demo/guard";

// Wrapped in React cache(): deduped per request, so the (app) layout and the
// page it renders share ONE session lookup instead of querying Supabase twice.
/** Организация + её подписка одним запросом (см. блок биллинга ниже). */
const ORG_WITH_SUB = "*, subscriptions(*)";
/** Строки компании и её депо для переключателя локаций. */
const DEPOT_COLS = "id, name, parent_id, location_name, federal_state";
type DepotRow = {
  id: string; name: string; parent_id: string | null; location_name: string | null; federal_state: string | null;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Второй фактор включён, а код в этой сессии не введён (aal1). Решение владельца
 * 28.09: у кого аутентификатор есть — без кода в приложение не пускаем; у кого
 * нет — 2FA остаётся рекомендацией (20.09), им это правило ничего не меняет.
 */
export function secondFactorPending(currentLevel: string | null | undefined, hasVerifiedFactor: boolean): boolean {
  return hasVerifiedFactor && currentLevel !== "aal2";
}

type AuthState = { userId: string | null; email: string; pending: boolean };

// Кто вошёл и введён ли второй фактор — один раз на запрос (React cache):
// getSessionContext, оболочка и /login спрашивают одно и то же.
const readAuthState = cache(async (): Promise<AuthState> => {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  // Обычный путь — сетевой getUser(): сервер авторизации знает об отзыве
  // доступа мгновенно (уволенный, отключённый провайдер), JWT — нет.
  // Запасной путь — только когда сервер авторизации НЕ ОТВЕТИЛ (500 под
  // нагрузкой, сеть), а кука с сессией есть: подпись проверяется локально
  // (getClaims; с ES256 без сети), и человек продолжает работать — PostgREST
  // проверяет JWT сам. Окно отзыва при этом ограничено сроком токена (час)
  // и длится ровно столько, сколько лежит сервер авторизации. Ответ «сессии
  // нет» (AuthSessionMissingError, невалидный refresh token) запасной путь
  // не открывает — это честный выход на /login.
  let userId = user?.id ?? null;
  let email = user?.email ?? "";
  // Ответ 4xx — тоже честный выход: удалённый (user_not_found) и забаненный
  // (user_banned) получают 403, а не AuthSessionMissingError, и до 20.10 их JWT на
  // втором устройстве ещё час собирал сессию через getClaims (ревью гардов, удаление
  // своего аккаунта). Запасной путь — только когда сервер не ответил или 5xx.
  const authDown = !!userError && !isAuthSessionMissingError(userError) && (userError.status === undefined || userError.status >= 500);
  if (!userId && authDown) {
    const { data: verified } = await supabase.auth.getClaims();
    const sub = verified?.claims?.sub;
    if (typeof sub === "string" && sub) {
      userId = sub;
      email = typeof verified?.claims?.email === "string" ? verified.claims.email : "";
    }
  }
  if (!userId) return { userId: null, email: "", pending: false };

  // Уровень сессии — из JWT в куке, без сети. Факторы — из свежего ответа
  // getUser (включил 2FA на другом устройстве — действует сразу); в запасном
  // пути без сервера авторизации — из сессии в куке (aal.nextLevel).
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const hasFactor = user
    ? (user.factors ?? []).some((f) => f.status === "verified")
    : aal?.nextLevel === "aal2";
  return { userId, email, pending: secondFactorPending(aal?.currentLevel ?? null, hasFactor) };
});

/**
 * Вошёл по паролю, а код 2FA не ввёл. Такому `getSessionContext` отдаёт null —
 * страницы, действия и выгрузки отказывают как без входа, — а /login и оболочка
 * ведут его на /login/2fa, а не на форму пароля.
 */
export async function isSecondFactorPending(): Promise<boolean> {
  return (await readAuthState()).pending;
}

export const getSessionContext = cache(
  async (): Promise<SessionContext | null> => {
    const supabase = await createClient();
    const { userId, email: userEmail, pending } = await readAuthState();
    // 2FA у человека включена, а код в этой сессии не введён: ни страниц, ни
    // server actions, ни выгрузок (до 28.09 гейт стоял только в оболочке, и
    // действие, вызванное напрямую, проходило на aal1).
    if (!userId || pending) return null;


    // profile / membership / platform-admin — все зависят только от userId.
    // Членств может быть несколько (депо, 127): читаем все активные в
    // детерминированном порядке.
    const [{ data: profile, error: profileErr }, { data: membershipRows, error: membersErr }, { data: platformRow, error: platformErr }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
      supabase
        .from("organization_members")
        .select("*")
        .eq("user_id", userId)
        .eq("is_active", true)
        .order("created_at", { ascending: true })
        .order("organization_id", { ascending: true }),
      supabase.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
    ]);
    // Ошибка базы — не «у человека нет организации». До 25.09 пустой ответ и
    // упавший запрос читались одинаково: база не ответила на секунду (как раз
    // при десяти людях на маленькой машине) — и оболочка уводила всех на
    // /login, человек думал, что его разлогинило, и входил заново, добавляя
    // нагрузки. Теперь сбой бросает исключение: его ловит граница ошибок
    // (app/error.tsx) — «страница не загрузилась, повторить», сессия цела.
    if (profileErr || membersErr || platformErr) {
      throw new Error(`session_unavailable: ${(profileErr ?? membersErr ?? platformErr)?.message ?? ""}`);
    }
    const memberships = (membershipRows ?? []) as OrganizationMember[];
    const isPlatformAdmin = Boolean(platformRow);

    // Фирмы человека (23.09). Членства могут лежать и в депо, и в разных
    // фирмах сразу: один человек работает в двух фирмах одним аккаунтом, права
    // в каждой свои. Шапке нужен список ФИРМ, а не локаций, поэтому каждое
    // членство сводим к его головной организации и схлопываем повторы.
    //
    // Зависит только от членств — поэтому стартует сразу, параллельно с поиском
    // активной организации, а не ступенью после него (25.09): сборку сессии
    // платит каждый запрос к серверу, и лишняя ступень — это время на КАЖДОЙ
    // странице и КАЖДОМ сохранении.
    const companiesPromise = (async (): Promise<{ id: string; name: string }[]> => {
      if (!memberships.length) return [];
      // Членство в депо: имя фирмы лежит на родителе — он приезжает вложенным в тот же
      // запрос (перф 16.10; до того дочитывался второй ступенью, и у человека с членством
      // в головной и в депо сборка сессии ждала её на каждой странице). Родителя, которого
      // RLS не показывает, нет и во вложении — как прежде не было во втором запросе.
      const memberIds = memberships.map((m) => m.organization_id);
      const { data: memberOrgs, error: embedError } = await supabase
        .from("organizations")
        .select("id, name, parent_id, parent:parent_id(id, name)")
        .in("id", memberIds);
      const heads = new Map<string, string>();
      if (embedError) {
        // Вложение не прочиталось (схема, кеш PostgREST) — без него переключатель
        // фирм молча опустел бы. Прежний путь: строки членств, потом родители.
        console.error("[session] companies embed failed, falling back:", embedError.message);
        const { data: plain } = await supabase.from("organizations").select("id, name, parent_id").in("id", memberIds);
        const missing: string[] = [];
        for (const o of (plain ?? []) as { id: string; name: string; parent_id: string | null }[]) {
          if (o.parent_id) missing.push(o.parent_id);
          else heads.set(o.id, o.name);
        }
        if (missing.length) {
          const { data: parents } = await supabase.from("organizations").select("id, name").in("id", [...new Set(missing)]);
          for (const p of (parents ?? []) as { id: string; name: string }[]) heads.set(p.id, p.name);
        }
        return [...heads.entries()].map(([id, name]) => ({ id, name }));
      }
      type MemberOrg = { id: string; name: string; parent_id: string | null; parent: { id: string; name: string } | null };
      const rows = (memberOrgs ?? []) as unknown as MemberOrg[];
      // Порядок как прежде: сначала головные из членств, затем фирмы депо.
      for (const o of rows) if (!o.parent_id) heads.set(o.id, o.name);
      for (const o of rows) if (o.parent_id && o.parent) heads.set(o.parent.id, o.parent.name);
      return [...heads.entries()].map(([id, name]) => ({ id, name }));
    })();

    const cookieStore = await cookies();
    const cookieOrg = cookieStore.get("kepwise-active-org")?.value ?? null;

    // Активная организация. Обычный юзер — cookie среди своих членств, иначе
    // первое членство (active-org.ts). Платформенный админ выбирает ТОЛЬКО
    // через куку (вкл. свою фирму); без куки — кабинет.
    // Один запрос на путь: кука валидируется сразу загрузкой полной строки организации.
    let activeOrgId = isPlatformAdmin ? null : resolveActiveOrg(memberships, cookieOrg);
    // PostgREST при уникальном индексе отдаёт вложение ОБЪЕКТОМ, а не массивом:
    // чтение как `[0]` молча выключало биллинг-гейт (финальный прогон 13.09).
    type WithSub = Organization & { subscriptions?: Subscription[] | Subscription | null };
    let organization: WithSub | null = null;
    // Головная организация активного депо: подписка, AVV и доступ провайдера
    // живут на ней. Для головной — она сама.
    let head: WithSub | null = null;
    // Строки компании и её депо. Раньше это была третья ступень ПОСЛЕ
    // организации и головной (ночной аудит 27.09, L8), а сборку сессии платит
    // каждая страница и каждое сохранение. Теперь список читается в одной волне
    // с организацией — в расчёте на то, что она сама головная (обычный случай);
    // если она депо, список компании идёт в одной волне с головной.
    let depotRows: DepotRow[] | null = null;
    const orgById = (id: string) => supabase.from("organizations").select(ORG_WITH_SUB).eq("id", id).maybeSingle();
    // Идентификатор уходит в строку фильтра `or`: из куки — только настоящий uuid.
    const companyRows = async (id: string): Promise<DepotRow[] | null> =>
      UUID_RE.test(id)
        ? (((await supabase.from("organizations").select(DEPOT_COLS).or(`id.eq.${id},parent_id.eq.${id}`)).data ??
            null) as DepotRow[] | null)
        : null;
    /** Головная организация и строки компании для найденной организации. */
    const headAndRows = async (
      data: WithSub,
      speculative: DepotRow[] | null,
    ): Promise<[WithSub | null, DepotRow[] | null]> => {
      if (!data.parent_id) return [data, speculative];
      const [h, rows] = await Promise.all([orgById(data.parent_id), companyRows(data.parent_id)]);
      return [h.data as WithSub | null, rows];
    };
    if (isPlatformAdmin) {
      if (cookieOrg) {
        const [{ data }, speculative] = await Promise.all([orgById(cookieOrg), companyRows(cookieOrg)]);
        if (data) {
          [head, depotRows] = await headAndRows(data as WithSub, speculative);
          // Клиент вправе отозвать доступ в любой момент, а кука активной орг живёт
          // 30 дней. Без этой проверки оператор, вошедший ДО отключения, продолжал
          // бы открывать страницы клиента — обещание «выключил и всё» не работало.
          // Своя организация под тумблер не попадает: там членство, а не поддержка.
          // Тумблер — свойство компании: у депо читаем головную.
          const ownOrg = memberships.some((m) => m.organization_id === data.id);
          if (ownOrg || head?.support_access_enabled) {
            organization = data;
            activeOrgId = data.id as string;
          }
        }
      }
    } else if (activeOrgId) {
      const [{ data, error: orgErr }, speculative] = await Promise.all([orgById(activeOrgId), companyRows(activeOrgId)]);
      // Та же причина, что выше: упавший запрос организации — сбой, а не «нет доступа».
      if (orgErr) throw new Error(`session_unavailable: ${orgErr.message}`);
      organization = data as WithSub | null;
      if (data) [head, depotRows] = await headAndRows(data as WithSub, speculative);
    }
    // Членство релевантно только для своей орг; в чужой (для платформенного админа) — null.
    const effectiveMembership = memberships.find((m) => m.organization_id === activeOrgId) ?? null;

    // Компания и депо человека. Депо — только с членством: о депо без доступа
    // человек не узнаёт нигде. Платформенный админ в чужой компании видит все
    // её депо (они ему доступны и без членства).
    let company: CompanyInfo | null = null;
    let depots: DepotInfo[] = [];
    if (organization && head) {
      company = {
        id: head.id,
        name: head.name,
        avv_accepted_at: head.avv_accepted_at ?? null,
        support_access_enabled: Boolean(head.support_access_enabled),
        // Настройка отпуска пишется в компанию (setOrgVacationWeek) — читаем
        // оттуда же, иначе в депо она выглядела бы неприменённой.
        vacation_week: head.vacation_week ?? "mon_fri",
        federal_state: head.federal_state ?? null,
        // Правила Warenschaden (267) — тоже настройка компании (п. 7 прогулки).
        warenschaden_fault_required: head.warenschaden_fault_required ?? true,
        warenschaden_expect_days: head.warenschaden_expect_days ?? 60,
      };
      const companyId = companyIdOf(organization);
      // Прочитаны в одной волне с организацией/головной (см. выше).
      const rows = depotRows ?? [];
      depots = effectiveMembership
        ? depotsFor(rows, memberships, companyId)
        : depotsFor(rows, rows.map((r) => ({ organization_id: r.id, created_at: "" })), companyId);
    }

    const companies = await companiesPromise;

    // Наблюдатель: платформенный админ в чужой орг (без членства) — только чтение.
    // Запись открывает активная сессия поддержки (platform_support_sessions).
    const observerMode = isPlatformAdmin && activeOrgId !== null && !effectiveMembership;
    // Метка «Все локации»: кука — только просьба, условия решает resolveScope.
    // Наблюдатель общего режима не получает (resolveScope отдаёт ему
    // { all: false, eligible: false }); права по депо — из своих членств
    // (платформенный админ-член компании — как любой член).
    const scopeCookie = cookieStore.get(SCOPE_COOKIE)?.value;
    const scope = resolveScope({
      cookie: scopeCookie,
      depots,
      observerMode,
      activeOrgId,
      memberships,
    });
    let supportMode = false;
    let supportExpiresAt: string | null = null;
    if (observerMode && activeOrgId !== null) {
      const { data: s } = await supabase
        .from("platform_support_sessions")
        .select("expires_at")
        .eq("admin_user_id", userId)
        .eq("organization_id", activeOrgId)
        .is("ended_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (s) {
        supportMode = true;
        supportExpiresAt = s.expires_at as string;
      }
    }

    // Effective UI locale: explicit cookie → chosen non-default profile → browser.
    const acceptLanguage = (await headers()).get("accept-language");
    const locale = resolveRequestLocale({
      cookieLocale: cookieStore.get("kepwise-locale")?.value,
      profileLocale: profile?.locale,
      acceptLanguage,
    });

    // Биллинг активной орг (гейт доступа). Fail-OPEN: ошибка чтения НЕ блокирует
    // платящего — возвращаем grandfathered(full) и тихо алертим (cron — авторитетный
    // продвигатель статуса). Отсутствие строки подписки ⇒ полный доступ.
    // Строка подписки приезжает вложенной в организацию (`ORG_WITH_SUB`): на
    // каждой странице и каждом действии это минус один поход в базу. Ошибку
    // чтения здесь не отличить от «строки нет» — PostgREST отдаёт пустой
    // список; в обоих случаях полный доступ, как и раньше при отсутствии строки.
    // Подписка — на компании: у депо берём строку головной (127).
    let billing: BillingContext | null = null;
    if (organization) {
      const raw = (head ?? organization).subscriptions;
      const sub = Array.isArray(raw) ? (raw[0] ?? null) : (raw ?? null);
      delete organization.subscriptions;
      if (head) delete head.subscriptions;
      try {
        billing = deriveBillingContext(sub, new Date());
      } catch (e) {
        billing = grandfatheredContext();
        void notifyBillingReadError(organization.id, e instanceof Error ? e.message : String(e));
      }
    }

    return {
      userId,
      email: userEmail,
      profile: profile ? { ...profile, locale } : null,
      membership: effectiveMembership,
      organization,
      isPlatformAdmin,
      observerMode,
      supportMode,
      supportExpiresAt,
      billing,
      company,
      depots,
      companies,
      scope,
      staleScope: isStaleScope(scopeCookie, scope),
      // Права человека в КАЖДОЙ локации фирмы (не только в активной): разделы, общие на
      // фирму (мастерская), решают по ним, показывать ли вход — см. `companyModuleLevel`.
      companyAccess: Object.fromEntries(
        memberships
          .filter((m) => depots.some((d) => d.id === m.organization_id))
          .map((m) => [m.organization_id, { is_owner: m.is_owner, module_access: m.module_access ?? null }]),
      ) as Record<string, { is_owner: boolean; module_access: Record<string, unknown> | null }>,
      // Согласие на ИИ (272): из профиля; у общего демо-аккаунта — из куки этого
      // браузера (иначе первый посетитель согласился бы за всех, и ревьюер Apple
      // диалога не увидел бы). Из уже прочитанного — без нового ожидания.
      aiConsentAt: isDemoEmail(userEmail)
        ? parseConsentCookie(cookieStore.get(AI_CONSENT_COOKIE)?.value)
        : effectiveConsentAt(profile),
    };
  },
);

// Владелец компании — всегда полный доступ.
export function isOwner(session: SessionContext): boolean {
  return Boolean(session.membership?.is_owner);
}

// Область «Администрирование» (аккаунты/права/настройки): владелец ИЛИ admin=edit ИЛИ платформенный.
// Платформенный админ-наблюдатель (чужая орг) — только при активной сессии поддержки.
export function canAdmin(session: SessionContext): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  return Boolean(m && (m.is_owner || m.module_access?.admin === "edit"));
}
// Совместимость: многие страницы зовут isAdmin для гейта настроек — теперь = canAdmin.
export const isAdmin = canAdmin;

// Просмотр модуля: владелец / админ-область / уровень view|edit.
export function hasModuleAccess(session: SessionContext, module: string): boolean {
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  const level = m.module_access?.[module as keyof typeof m.module_access];
  return level === "view" || level === "edit";
}

/**
 * Открывается ли карточка сотрудника (`/employees/<id>`): админ, «Персонал» (`hr`) или «Автопарк»
 * (`fleet`). В карточке налоговые номера, IBAN и больничные, поэтому правило узкое и одно на всех:
 * гард страницы и каждая ссылка на неё берут решение отсюда. Ссылка без права молча уводила человека
 * на домашний экран (17.11.2026) — без права имя выводим текстом.
 */
export function canOpenEmployeeCard(session: SessionContext): boolean {
  return isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet");
}

/**
 * Уровень права на модуль в ЛЮБОЙ локации фирмы — для разделов, общих на фирму (мастерская:
 * право `maintenance` в любой её организации открывает всю мастерскую, как решают RLS-хелперы
 * `module_company_ids` / `edit_company_ids`). Только для видимости входа (вкладка, плитка,
 * набор инструментов ассистента): страницы и действия перепроверяют право сами.
 */
export function companyModuleLevel(session: SessionContext, module: string): "edit" | "view" | null {
  if (session.isPlatformAdmin) return "edit";
  let best: "edit" | "view" | null = null;
  const all = [
    ...(session.membership ? [{ is_owner: session.membership.is_owner, module_access: session.membership.module_access as Record<string, unknown> | null }] : []),
    ...Object.values(session.companyAccess ?? {}),
  ];
  for (const a of all) {
    if (a.is_owner || a.module_access?.admin === "edit") return "edit";
    const level = a.module_access?.[module];
    if (level === "edit") return "edit";
    if (level === "view") best = "view";
  }
  return best;
}

// Доступ к ИИ (ассистент, фото-разбор, подсказки, Vision, ИИ-импорт).
// Семантика ОБРАТНАЯ обычным модулям: ключа 'ai' нет → доступ ЕСТЬ
// (обратная совместимость), 'none' → владелец выключил. Админ — всегда.
export function hasAiAccess(session: SessionContext): boolean {
  // Наблюдатель без сессии поддержки только читает — квоту клиента не тратит.
  if (session.isPlatformAdmin) return !session.observerMode || session.supportMode;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.ai !== "none";
}

/**
 * Согласие самого человека на ИИ-функции (272, Apple 5.1.2(i)) — третий слой после
 * выключателя фирмы и права `module_access.ai`. Проверяется в каждом роуте и действии,
 * которое зовёт модель с данными пользователя (сторож `src/lib/qa/ai-consent-guard.test.ts`);
 * клиент без согласия запрос не шлёт, а сервер без согласия не отправит — defense-in-depth.
 * Платформенный админ в сессии поддержки — тоже человек, спрашиваем и его. Недельный отчёт
 * платформы (псевдонимизированный, без людей) не гейтится.
 */
export function hasAiConsent(session: SessionContext): boolean {
  return Boolean(session.aiConsentAt);
}

// Видимость счётчика расхода ИИ: админ/владелец всегда, остальные — по праву
// 'ai_usage' = 'view' (отдельный пункт в «Команда и права»).
export function canSeeAiUsage(session: SessionContext): boolean {
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.ai_usage === "view";
}

// Гейт биллинга: может ли активная орг ВООБЩЕ писать (создавать/редактировать).
/**
 * Есть ли кому действовать в активной организации.
 *
 * Раньше каждый гард требовал членства — и платформенный админ, вошедший в
 * компанию клиента, упирался в «Unauthorized» ещё до проверки прав на модуль:
 * членства в чужой орге у него нет по устройству. Режим поддержки заменяет
 * членство ровно для этого случая. Права на конкретный модуль по-прежнему
 * решает canEditModule — здесь только вопрос «есть ли субъект действия».
 */
export type OrgSessionContext = SessionContext & {
  organization: NonNullable<SessionContext["organization"]>;
};

export function hasOrgContext(session: SessionContext | null): session is OrgSessionContext {
  if (!session?.organization) return false;
  return Boolean(session.membership) || session.supportMode;
}

// Персонал платформы (и режим поддержки) никогда не гейтится биллингом. Полный доступ
// только при accessLevel 'full' (trial/active/grace). read_only/blocked ⇒ запись закрыта.
// Нет billing-контекста (кабинет платформы без активной орг) — не блокируем.
export function canWrite(session: SessionContext): boolean {
  if (session.isPlatformAdmin) return true;
  if (!session.billing) return true;
  return session.billing.accessLevel === "full";
}

// Типизированная ошибка «орг в режиме только-чтение по подписке» (для телеметрии/UI).
export class SubscriptionReadOnlyError extends Error {
  // `digest` — единственное, что Next доносит до клиента в прод-сборке
  // (см. src/lib/actions/action-error.ts); без него read-only показывал «Ошибка».
  readonly digest = "subscription_read_only";
  constructor() {
    super("subscription_read_only");
    this.name = "SubscriptionReadOnlyError";
  }
}

// Гард записи для АДМИН-действий, которые НЕ проходят через canEditModule
// (team/organization/responsibilities и точечные isAdmin-проверки). Кидает при read-only/blocked.
// «Все локации» — только чтение: правка требует одной выбранной локации, поэтому
// режим проверяется ПЕРВЫМ, до подписки (код отказа объясняет, что сделать).
export function assertCanWrite(session: SessionContext): void {
  if (isPickScope(session)) throw new ActionError("allLocPickToEdit");
  if (!canWrite(session)) throw new SubscriptionReadOnlyError();
}

/**
 * Код отказа гарда правки (/qa 08.10, U3). В «Все локации» право правки снимает
 * режим, а не выдача: вкладка, открытая в одной локации, пока в соседней
 * включили общий вид (кука общая), получала «на этот раздел у тебя нет прав…
 * выдаёт администратор» — неправду. В общем режиме отказ называет, что сделать
 * (`allLocPickToEdit`), в обычном — код гарда как был.
 */
export function editRefusalCode(session: SessionContext | null | undefined, code = "Forbidden"): string {
  return session && isPickScope(session) ? "allLocPickToEdit" : code;
}

/** То же для `throw`: `throw refuseEdit(session)` вместо `throw new ActionError("Forbidden")`. */
export function refuseEdit(session: SessionContext | null | undefined, code = "Forbidden"): ActionError {
  return new ActionError(editRefusalCode(session, code));
}

// Редактирование модуля: владелец / админ-область / уровень edit — И орг может писать (биллинг).
// Платформенный админ-наблюдатель (чужая орг) — запись только в режиме поддержки.
// Владелец тоже гейтится биллингом (его ветка НИЖЕ байпаса платформы).
export function canEditModule(session: SessionContext, module: string): boolean {
  return hasModuleEditRight(session, module) && canWrite(session);
}

/**
 * Право «изменять» на модуль БЕЗ биллинг-гейта. Нужно ровно там, где действие
 * возвращает в безопасное состояние и остаётся доступным при read_only —
 * разблокировка машины в KEPgeo (спек 26.09, решение 9): обездвиженный фургон
 * дороже подписки. Для всего остального — `canEditModule`.
 */
export function hasModuleEditRight(session: SessionContext, module: string): boolean {
  // «Все локации» — только чтение для всех, включая владельца и платформу:
  // правка идёт в одной выбранной локации. Режим — первой строкой, до байпасов.
  if (isPickScope(session)) return false;
  return moduleEditRightIgnoringScope(session, module);
}

/**
 * Право «изменять» на модуль в активной организации без учёта режима «Все
 * локации». Не гард записи — только для видимости (показать ли кнопку или
 * раздел, который в общем режиме всё равно ведёт к выбору локации).
 */
export function moduleEditRightIgnoringScope(session: SessionContext, module: string): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  return (
    m.is_owner ||
    m.module_access?.admin === "edit" ||
    m.module_access?.[module as keyof typeof m.module_access] === "edit"
  );
}
