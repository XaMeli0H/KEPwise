// Разделы настроек (11.10): один список решает и хаб, и колонку на ПК, и гард страницы
// раздела — раздел есть, только если человеку в нём доступен хотя бы один пункт.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { settingsSections } from "./sections";

function session(over: {
  access?: Record<string, string>;
  owner?: boolean;
  depot?: boolean;
  all?: boolean;
  headAmongDepots?: boolean;
  company?: boolean;
}): SessionContext {
  return {
    userId: "u1",
    email: "u@x",
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    organization: { id: over.depot ? "d1" : "h1", parent_id: over.depot ? "h1" : null, name: "Firma" },
    company: over.company === false ? null : { id: "h1", name: "Firma" },
    membership: { is_owner: Boolean(over.owner), is_active: true, module_access: over.access ?? {} },
    depots: over.headAmongDepots ? [{ id: "h1", isHead: true }] : [],
    companies: [],
    scope: { all: Boolean(over.all) },
    profile: null,
  } as unknown as SessionContext;
}
const keys = (s: SessionContext) => settingsSections(s).map((x) => `${x.key}:${x.href}`);

describe("разделы настроек", () => {
  it("сотрудник без прав на фирму: профиль и поддержка", () => {
    expect(keys(session({ access: { worktime: "view" } }))).toEqual(["profile:/settings/profile", "support:/settings/support"]);
  });

  it("владелец головной фирмы: все шесть", () => {
    expect(keys(session({ owner: true }))).toEqual([
      "profile:/settings/profile",
      "company:/settings/company",
      "team:/settings/team",
      "rules:/settings/rules",
      "connections:/settings/connections",
      "support:/settings/support",
    ]);
  });

  it("раздел из единственной ссылки ведёт сразу на неё", () => {
    expect(keys(session({ access: { onboarding: "edit" } }))).toContain("rules:/settings/onboarding");
    expect(keys(session({ access: { telematics: "view" } }))).toContain("connections:/settings/telematics");
    expect(keys(session({ access: { billing: "view" } }))).toContain("company:/settings/billing");
    // Формы права «Настройки компании» есть — раздел открывается своей страницей.
    expect(keys(session({ access: { org: "view", onboarding: "edit" } }))).toContain("rules:/settings/rules");
  });

  it("только «Ответственные» — вход прямо туда", () => {
    expect(keys(session({ access: { responsibilities: "edit" } }))).toContain("team:/settings/responsibilities");
  });

  it("«Все локации»: только профиль", () => {
    expect(keys(session({ owner: true, all: true }))).toEqual(["profile:/settings/profile"]);
  });

  it("локация: поддержки нет; подсказка про головную — только тому, кто в ней состоит", () => {
    expect(keys(session({ depot: true, access: { worktime: "view" } }))).toEqual(["profile:/settings/profile"]);
    expect(keys(session({ depot: true, headAmongDepots: true, access: { worktime: "view" } }))).toContain("support:/settings/support");
  });
});
