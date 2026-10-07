import { describe, expect, it } from "vitest";
import { isAllScope, resolveScope, SCOPE_COOKIE, scopeGaps, scopeOrgIds } from "@/lib/auth/scope";
import type { DepotInfo } from "@/lib/auth/active-org";
import type { SessionContext, SessionScope } from "@/types/database";

const depots: DepotInfo[] = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Depot Süd", isHead: false, federal_state: "BY" },
];
const m = (id: string, access: Record<string, unknown>, is_owner = false) => ({
  organization_id: id,
  is_owner,
  module_access: access,
});

/** Сессия с нужной меткой: активная организация и депо из `depots` выше. */
const sessionWith = (scope: SessionScope, activeOrgId: string | null): SessionContext =>
  ({
    userId: "u1",
    email: "a@b.c",
    profile: null,
    membership: null,
    organization: activeOrgId ? ({ id: activeOrgId } as SessionContext["organization"]) : null,
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    supportExpiresAt: null,
    billing: null,
    company: null,
    depots,
    companies: [],
    scope,
  }) as SessionContext;

describe("resolveScope", () => {
  it("кука называется kepwise-scope", () => expect(SCOPE_COOKIE).toBe("kepwise-scope"));

  it("all-mode with two depots and fleet right", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
    });
    expect(s).toEqual({ all: true, eligible: true, orgIds: ["H", "S"], access: expect.any(Object) });
  });

  it("access — только по депо из списка, с флагом владельца и правами", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" }, true), m("S", { hr: "edit" }), m("X", { fleet: "edit" })],
    });
    expect(s.all && s.access).toEqual({
      H: { is_owner: true, module_access: { fleet: "view" } },
      S: { is_owner: false, module_access: { hr: "edit" } },
    });
  });

  it("not 'all' cookie, but two depots and fleet right → eligible", () => {
    expect(
      resolveScope({
        cookie: null,
        depots,
        observerMode: false,
        activeOrgId: "H",
        memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
      }),
    ).toEqual({ all: false, eligible: true });
  });

  it("ignored: one depot", () => {
    const s = resolveScope({
      cookie: "all",
      depots: [depots[0]],
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("ignored: observer", () => {
    const s = resolveScope({ cookie: "all", depots, observerMode: true, activeOrgId: "H", memberships: [] });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("ignored: observer even with memberships", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: true,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("ignored: no active org", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: null,
      memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("ignored: no fleet and no hr anywhere", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { inspection: "edit" }), m("S", { inspection: "edit" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("право hr в одном депо достаточно", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { inspection: "edit" }), m("S", { hr: "view" })],
    });
    expect(s.all).toBe(true);
  });

  it("право fleet в организации вне депо не считается", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { inspection: "edit" }), m("S", {}), m("X", { fleet: "edit" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("ignored: cookie other than 'all'", () => {
    const s = resolveScope({
      cookie: "x",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
    });
    expect(s.all).toBe(false);
  });

  it("owner and admin=edit grant every module", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", {}, true), m("S", { admin: "edit" })],
    });
    expect(s.all).toBe(true);
    const session = sessionWith(s, "H");
    expect(scopeOrgIds(session, "fleet")).toEqual(["H", "S"]);
    expect(scopeOrgIds(session, "hr")).toEqual(["H", "S"]);
    expect(scopeGaps(session, "hr")).toEqual([]);
  });
});

describe("scopeOrgIds / scopeGaps / isAllScope", () => {
  it("scopeOrgIds: normal mode = active org", () =>
    expect(scopeOrgIds(sessionWith({ all: false, eligible: false }, "H"), "fleet")).toEqual(["H"]));

  it("scopeOrgIds: normal mode without active org = empty", () =>
    expect(scopeOrgIds(sessionWith({ all: false, eligible: false }, null), "fleet")).toEqual([]));

  it("scopeGaps: normal mode = none", () =>
    expect(scopeGaps(sessionWith({ all: false, eligible: true }, "H"), "fleet")).toEqual([]));

  it("scopeOrgIds: desync drops depot without the module, scopeGaps names it", () => {
    const s = sessionWith(
      resolveScope({
        cookie: "all",
        depots,
        observerMode: false,
        activeOrgId: "H",
        memberships: [m("H", { fleet: "view" }), m("S", { hr: "view" })],
      }),
      "H",
    );
    expect(scopeOrgIds(s, "fleet")).toEqual(["H"]);
    expect(scopeGaps(s, "fleet").map((d) => d.id)).toEqual(["S"]);
  });

  it("уровень, отличный от view/edit, права не даёт", () => {
    const s = sessionWith(
      resolveScope({
        cookie: "all",
        depots,
        observerMode: false,
        activeOrgId: "H",
        memberships: [m("H", { fleet: "edit" }), m("S", { fleet: "none" })],
      }),
      "H",
    );
    expect(scopeOrgIds(s, "fleet")).toEqual(["H"]);
  });

  it("isAllScope", () => {
    expect(isAllScope(sessionWith({ all: false, eligible: true }, "H"))).toBe(false);
    expect(
      isAllScope(sessionWith({ all: true, eligible: true, orgIds: ["H", "S"], access: {} }, "H")),
    ).toBe(true);
  });

  it("сессия без scope (частичная из тестов) = обычный режим, без TypeError", () => {
    const partial = { ...sessionWith({ all: false, eligible: false }, "H"), scope: undefined } as unknown as SessionContext;
    expect(isAllScope(partial)).toBe(false);
    expect(scopeOrgIds(partial, "fleet")).toEqual(["H"]);
    expect(scopeGaps(partial, "fleet")).toEqual([]);
  });
});
