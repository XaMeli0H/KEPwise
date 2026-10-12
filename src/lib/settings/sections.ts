// src/lib/settings/sections.ts — разделы настроек (11.10: лента из 19 блоков разложена
// по шести разделам). Один список — и для хаба /settings, и для колонки разделов на ПК,
// и для гарда каждой страницы раздела: раздел есть, только если человеку в нём
// доступен хотя бы один пункт. Условия пунктов — те же, что были у блоков ленты.
import { isPickScope } from "@/lib/auth/scope";
import { canSeeAiUsage, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import type { AppIconName } from "@/components/ui/app-icon";

export type SettingsSectionKey = "profile" | "company" | "team" | "rules" | "connections" | "support";

export interface SettingsSection {
  key: SettingsSectionKey;
  href: string;
  icon: AppIconName;
  titleKey: string;
  descKey: string;
}

/** Что из настроек фирмы человеку доступно — по пунктам. Страницы разделов читают отсюда же. */
export function settingsAccess(session: SessionContext) {
  // С 14.09 (145) у каждого раздела настроек своё выдаваемое право. Админ видит всё.
  const can = (m: string) => isAdmin(session) || hasModuleAccess(session, m);
  const inDepot = Boolean(session.organization?.parent_id);
  const admin = isAdmin(session);
  const headAdmin = !inDepot && admin;
  return {
    // «Все локации» (07.10): только личное; блоки фирмы — про скрытую активную локацию.
    personalOnly: isPickScope(session),
    inDepot,
    admin,
    headAdmin,
    org: can("org"),
    depots: can("depots") && Boolean(session.company),
    // Связанные фирмы (236): свойство головной фирмы; видит владелец или админ.
    linked: headAdmin && Boolean(session.company),
    billing: can("billing"),
    team: can("team"),
    responsibilities: can("responsibilities"),
    onboarding: can("onboarding"),
    telematics: can("telematics"),
    aiSwitch: headAdmin,
    aiUsage: canSeeAiUsage(session),
    // «Поддержка» — свойство компании (127): в депо её нет, только подсказка, где искать.
    supportBlock: !inDepot,
    depotNotice: inDepot && session.depots.some((d) => d.isHead),
  };
}

export type SettingsAccess = ReturnType<typeof settingsAccess>;

/** Раздел из единственной ссылки открывает её сразу: страница-прокладка — лишнее нажатие. */
function only(forms: boolean, links: [boolean, string][], sectionHref: string): string {
  const open = links.filter(([shown]) => shown);
  return !forms && open.length === 1 ? open[0][1] : sectionHref;
}

export function settingsSections(session: SessionContext): SettingsSection[] {
  const a = settingsAccess(session);
  const out: SettingsSection[] = [
    { key: "profile", href: "/settings/profile", icon: "user", titleKey: "setProfile", descKey: "setProfileDesc" },
  ];
  if (a.personalOnly) return out;
  if (a.org || a.depots || a.linked || a.billing) {
    const href = only(a.org, [[a.depots, "/settings/depots"], [a.linked, "/settings/linked"], [a.billing, "/settings/billing"]], "/settings/company");
    out.push({ key: "company", href, icon: "grid", titleKey: "setCompany", descKey: "setCompanyDesc" });
  }
  // «Команда и права» — один вход с вкладками; с одним правом «Ответственные» — прямо туда.
  if (a.team || a.responsibilities) {
    out.push({
      key: "team",
      href: a.team ? "/settings/team" : "/settings/responsibilities",
      icon: "shield",
      titleKey: a.team ? "team" : "responsibilities",
      descKey: "setTeamDesc",
    });
  }
  if (a.org || a.onboarding) {
    // Кадровик с одним правом на чек-лист приёма доходит до него в одно нажатие (B4).
    const href = only(a.org, [[a.onboarding, "/settings/onboarding"]], "/settings/rules");
    out.push({ key: "rules", href, icon: "list", titleKey: "setRules", descKey: "setRulesDesc" });
  }
  if (a.telematics || a.aiSwitch || a.aiUsage) {
    const href = only(a.aiSwitch || a.aiUsage, [[a.telematics, "/settings/telematics"]], "/settings/connections");
    out.push({ key: "connections", href, icon: "zap", titleKey: "setConnections", descKey: "setConnectionsDesc" });
  }
  if (a.supportBlock || a.depotNotice) {
    out.push({ key: "support", href: "/settings/support", icon: "support", titleKey: "setSupport", descKey: "setSupportDesc" });
  }
  return out;
}
