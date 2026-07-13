import { describe, expect, it } from "vitest";
import { canAdmin, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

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
  hasVerifiedTotp: true,
  needsMfaChallenge: false,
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
