import { cache } from "react";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { resolveRequestLocale } from "@/lib/i18n/messages";
import { deriveBillingContext, grandfatheredContext } from "@/lib/billing/access";
import { notifyBillingReadError } from "@/lib/billing/alert-server";
import type { BillingContext, SessionContext, Subscription } from "@/types/database";

// Wrapped in React cache(): deduped per request, so the (app) layout and the
// page it renders share ONE session lookup instead of querying Supabase twice.
/** Организация + её подписка одним запросом (см. блок биллинга ниже). */
const ORG_WITH_SUB = "*, subscriptions(*)";

export const getSessionContext = cache(
  async (): Promise<SessionContext | null> => {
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
    let userEmail = user?.email ?? "";
    if (!userId && userError && !isAuthSessionMissingError(userError)) {
      const { data: verified } = await supabase.auth.getClaims();
      const sub = verified?.claims?.sub;
      if (typeof sub === "string" && sub) {
        userId = sub;
        userEmail = typeof verified?.claims?.email === "string" ? verified.claims.email : "";
      }
    }
    if (!userId) return null;

    // profile / membership / platform-admin — все зависят только от userId.
    const [{ data: profile }, { data: membership }, { data: platformRow }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
      supabase
        .from("organization_members")
        .select("*")
        .eq("user_id", userId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle(),
      supabase.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
    ]);
    const isPlatformAdmin = Boolean(platformRow);

    const cookieStore = await cookies();

    // Активная организация. Обычный юзер — своя. Платформенный админ выбирает
    // ТОЛЬКО через куку kepwise-active-org (вкл. свою фирму); без куки — кабинет.
    // Один запрос на путь: кука валидируется сразу загрузкой полной строки организации.
    let activeOrgId = isPlatformAdmin ? null : (membership?.organization_id ?? null);
    let organization = null;
    if (isPlatformAdmin) {
      const cookieOrg = cookieStore.get("kepwise-active-org")?.value;
      if (cookieOrg) {
        const { data } = await supabase.from("organizations").select(ORG_WITH_SUB).eq("id", cookieOrg).maybeSingle();
        // Клиент вправе отозвать доступ в любой момент, а кука активной орг живёт
        // 30 дней. Без этой проверки оператор, вошедший ДО отключения, продолжал
        // бы открывать страницы клиента — обещание «выключил и всё» не работало.
        // Своя организация под тумблер не попадает: там членство, а не поддержка.
        const ownOrg = membership?.organization_id === data?.id;
        if (data && (ownOrg || data.support_access_enabled)) {
          organization = data;
          activeOrgId = data.id as string;
        }
      }
    } else if (activeOrgId) {
      const { data } = await supabase.from("organizations").select(ORG_WITH_SUB).eq("id", activeOrgId).maybeSingle();
      organization = data;
    }
    // Членство релевантно только для своей орг; в чужой (для платформенного админа) — null.
    const effectiveMembership =
      membership && membership.organization_id === activeOrgId ? membership : null;

    // Наблюдатель: платформенный админ в чужой орг (без членства) — только чтение.
    // Запись открывает активная сессия поддержки (platform_support_sessions).
    const observerMode = isPlatformAdmin && activeOrgId !== null && !effectiveMembership;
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
    let billing: BillingContext | null = null;
    if (organization) {
      const subRows = (organization as { subscriptions?: Subscription[] | null }).subscriptions;
      delete (organization as { subscriptions?: unknown }).subscriptions;
      try {
        billing = deriveBillingContext(subRows?.[0] ?? null, new Date());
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

// Доступ к ИИ (ассистент, фото-разбор, подсказки, Vision, ИИ-импорт).
// Семантика ОБРАТНАЯ обычным модулям: ключа 'ai' нет → доступ ЕСТЬ
// (обратная совместимость), 'none' → владелец выключил. Админ — всегда.
export function hasAiAccess(session: SessionContext): boolean {
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.ai !== "none";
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
export function assertCanWrite(session: SessionContext): void {
  if (!canWrite(session)) throw new SubscriptionReadOnlyError();
}

// Редактирование модуля: владелец / админ-область / уровень edit — И орг может писать (биллинг).
// Платформенный админ-наблюдатель (чужая орг) — запись только в режиме поддержки.
// Владелец тоже гейтится биллингом (его ветка НИЖЕ байпаса платформы).
export function canEditModule(session: SessionContext, module: string): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  const perm =
    m.is_owner ||
    m.module_access?.admin === "edit" ||
    m.module_access?.[module as keyof typeof m.module_access] === "edit";
  return perm && canWrite(session);
}
