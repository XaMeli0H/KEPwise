// src/lib/marktzugang/page-context.ts — вход на любую страницу Marktzugang.
// Право — своё `marktzugang` (207), реестр — у компании (головной организации).
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { companyIdOf } from "@/lib/auth/active-org";
import { canWrite, getSessionContext, hasAiAccess, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { aiOrgStatus } from "@/lib/ai/client";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/messages";
import { getMaState } from "./query";
import { isSoleProprietor } from "./recognition";
import { issueDateRequired } from "./trackers";

export type GapLinks = { employees: boolean; fleet: boolean; depots: boolean };

export async function maPageContext() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "marktzugang")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const companyId = session.company?.id ?? companyIdOf(session.organization);
  const today = todayIn(session.organization.timezone);
  const state = await getMaState(companyId, today, true);
  // Кнопки — по праву базы (те же хелперы, что у политик) И подписке: в режиме
  // только чтения запись закрыта, и кнопка не должна обещать обратного.
  // Действия проверяют право в АКТИВНОЙ организации (requireMaEdit), база —
  // в любой организации фирмы. Экран следует действиям: иначе в депо с
  // просмотром кнопки были, а каждое сохранение получало отказ (QA 29.09, R2).
  const editHere = hasModuleEditRight(session, "marktzugang");
  const canEdit = state.rights.canEdit && canWrite(session) && editHere;
  /** Право правки есть, но в другой организации фирмы — скажем, где править. */
  const editElsewhere = state.rights.canEdit && canWrite(session) && !editHere;
  // Закрытые документы — только админ головной без сеанса поддержки (207,
  // `ma_restricted_company_ids`): провайдеру они закрыты и базой, и экраном.
  const isCompanyAdmin = state.rights.canSeeRestricted;
  // Ссылки «не хватает данных» ведут в чужие разделы: без права туда человека
  // молча вернуло бы на домашнюю — вместо ссылки скажем, кто это исправит (QA 29.09).
  const gapLinks: GapLinks = {
    employees: hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet"),
    fleet: hasModuleAccess(session, "fleet"),
    depots: hasModuleAccess(session, "depots"),
  };
  return { session, locale, companyId, today, state, canEdit, editElsewhere, isCompanyAdmin, gapLinks, userId: session.userId };
}

/** Справочники для формы документа: типы, кассы, GF, общины. */
export function documentFormOptions(state: Awaited<ReturnType<typeof maPageContext>>["state"]) {
  const types = [...state.catalog.docTypes.values()]
    .filter((x) => x.active_to === null)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((x) => ({
      code: x.code,
      name: x.name_de,
      instance_kind: x.instance_kind,
      validity_source: x.validity_source,
      high: x.sensitivity === "high",
      issueRequired: issueDateRequired(x, state.catalog.items),
    }));
  const insurers = [...state.catalog.insurers.values()]
    // Закрытые кассы (слитые) в выбор не идут: новая справка — от преемника.
    .filter((h) => h.code !== "PKV" && (!h.active_to || h.active_to >= state.today))
    .map((h) => ({ code: h.code, name: h.name }));
  return {
    types,
    insurers,
    directors: state.directors.map((d) => ({ id: d.id, name: d.full_name })),
    gemeinden: state.gemeinden,
    soleProprietor: isSoleProprietor(state.profile?.legal_form_code),
  };
}

/** Путь «назад» — только свой раздел (значение приходит из адреса). */
export function safeMaBack(raw: string | undefined, fallback: string): string {
  return raw && /^\/marktzugang(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_-]*)?$/.test(raw) ? raw : fallback;
}

export type MaAiAvailability = { ready: true } | { ready: false; reason: "no_access" | "not_configured" | "limit" | "support" | "off" };

/**
 * Можно ли распознавать пакет ИИ: доступ человека к ИИ, ключ, квота компании.
 * Квоту проверяем ДО загрузки файла — иначе форма обещала бы распознавание, а
 * отказ пришёл бы после выбора файла (прогулка этапа 3, п. 5).
 */
export async function maAiAvailability(
  session: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>,
): Promise<MaAiAvailability> {
  if (session.isPlatformAdmin && session.observerMode) return { ready: false, reason: "support" };
  if (!hasAiAccess(session)) return { ready: false, reason: "no_access" };
  const orgId = session.organization!.id;
  // Выключатель фирмы (216) — своей причиной: «не настроено» отправляло бы в поддержку.
  const status = await aiOrgStatus(orgId);
  if (status === "off") return { ready: false, reason: "off" };
  if (status !== "ready") return { ready: false, reason: "not_configured" };
  try {
    const usage = await getUsageStatus(orgId);
    if (usage.status === "blocked") return { ready: false, reason: "limit" };
  } catch {
    return { ready: false, reason: "not_configured" };
  }
  return { ready: true };
}
