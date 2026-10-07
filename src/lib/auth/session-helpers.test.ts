import { describe, expect, it } from "vitest";
import { canAdmin, canEditModule, canWrite, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import type { AccessLevel, BillingContext, SessionContext } from "@/types/database";

const base: SessionContext = {
  userId: "u1",
  email: "a@b.c",
  profile: null,
  membership: null,
  organization: { id: "org1" } as SessionContext["organization"],
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  supportExpiresAt: null,
  billing: null,
  company: null,
  depots: [], companies: [],
  scope: { all: false, eligible: false },
};

const member = (module_access: Record<string, string>, is_owner = false) =>
  ({
    ...base,
    membership: { organization_id: "org1", is_owner, module_access, is_active: true },
  }) as unknown as SessionContext;

describe("платформенный админ: наблюдатель и поддержка", () => {
  const observer: SessionContext = {
    ...base,
    isPlatformAdmin: true,
    observerMode: true,
  };
  it("наблюдатель видит модули, но не редактирует", () => {
    expect(hasModuleAccess(observer, "fleet")).toBe(true);
    expect(canEditModule(observer, "fleet")).toBe(false);
    expect(canAdmin(observer)).toBe(false);
  });
  it("режим поддержки открывает запись и админ-зону", () => {
    const support = { ...observer, supportMode: true, supportExpiresAt: "2026-07-11T12:00:00Z" };
    expect(canEditModule(support, "fleet")).toBe(true);
    expect(canAdmin(support)).toBe(true);
  });
  it("в своей орг (есть членство) платформенный админ = обычный владелец", () => {
    const own = { ...member({}, true), isPlatformAdmin: true };
    expect(canEditModule(own, "fleet")).toBe(true);
    expect(canAdmin(own)).toBe(true);
  });
});

describe("обычные пользователи не затронуты", () => {
  it("view видит, но не редактирует", () => {
    const viewer = member({ fleet: "view" });
    expect(hasModuleAccess(viewer, "fleet")).toBe(true);
    expect(canEditModule(viewer, "fleet")).toBe(false);
  });
  it("edit редактирует, владелец — админ", () => {
    expect(canEditModule(member({ fleet: "edit" }), "fleet")).toBe(true);
    expect(canAdmin(member({}, true))).toBe(true);
  });
  it("член без доступа к модулю не видит и не редактирует", () => {
    const none = member({});
    expect(hasModuleAccess(none, "fleet")).toBe(false);
    expect(canEditModule(none, "fleet")).toBe(false);
  });
});

describe("гейт биллинга (read-only при неоплате)", () => {
  const billing = (accessLevel: AccessLevel): BillingContext => ({
    status: accessLevel === "full" ? "active" : "read_only",
    accessLevel,
    inTrial: false,
    inGrace: false,
    needsPayment: accessLevel !== "full",
    daysLeft: null,
    trialEndsAt: null,
    graceEndsAt: null,
    readOnlySince: null,
    grandfathered: false,
  });
  const withBilling = (s: SessionContext, level: AccessLevel): SessionContext => ({
    ...s,
    billing: billing(level),
  });

  it("full: редактор пишет, canWrite=true", () => {
    const s = withBilling(member({ fleet: "edit" }), "full");
    expect(canWrite(s)).toBe(true);
    expect(canEditModule(s, "fleet")).toBe(true);
    expect(hasModuleAccess(s, "fleet")).toBe(true); // просмотр остаётся
  });

  it("read_only: редактор НЕ пишет, но видит и экспортирует", () => {
    const s = withBilling(member({ fleet: "edit" }), "read_only");
    expect(canWrite(s)).toBe(false);
    expect(canEditModule(s, "fleet")).toBe(false);
    expect(hasModuleAccess(s, "fleet")).toBe(true); // чтение НЕ гейтится
  });

  it("read_only: владелец тоже гейтится", () => {
    const s = withBilling(member({}, true), "read_only");
    expect(canEditModule(s, "fleet")).toBe(false);
  });

  it("read_only: платформенный персонал НЕ гейтится биллингом", () => {
    const s = { ...withBilling(member({}, true), "read_only"), isPlatformAdmin: true };
    expect(canWrite(s)).toBe(true);
    expect(canEditModule(s, "fleet")).toBe(true);
  });

  it("нет billing-контекста ⇒ не гейтим (grandfathered/кабинет)", () => {
    expect(canWrite(member({ fleet: "edit" }))).toBe(true);
  });
});

describe("hasOrgContext — есть ли кому действовать в организации", () => {
  it("обычный участник работает в своей организации", () => {
    expect(hasOrgContext(member({ fleet: "edit" }))).toBe(true);
  });

  it("платформенный админ-наблюдатель без сессии поддержки — не действует", () => {
    expect(hasOrgContext({ ...base, isPlatformAdmin: true, observerMode: true })).toBe(false);
  });

  it("режим поддержки заменяет членство: провайдер работает в чужой компании", () => {
    expect(
      hasOrgContext({ ...base, isPlatformAdmin: true, observerMode: true, supportMode: true }),
    ).toBe(true);
  });

  it("без организации действовать негде даже в режиме поддержки", () => {
    expect(
      hasOrgContext({ ...base, organization: null, supportMode: true }),
    ).toBe(false);
  });

  it("нет сессии — нет контекста", () => {
    expect(hasOrgContext(null)).toBe(false);
  });
});
