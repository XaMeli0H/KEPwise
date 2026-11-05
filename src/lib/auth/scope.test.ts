import { describe, expect, it } from "vitest";
import {
  allScopeLanding,
  backToAllShown,
  isStaleScope,
  listStayOn,
  allScopePathAllowed,
  companyViewLabel,
  isAllScope,
  isPickScope,
  scopePickable,
  locationsOpenHref,
  pickHref,
  resolveLocationsOpen,
  resolveScope,
  scopeTarget,
  SCOPE_COOKIE,
  scopeGaps,
  scopeOrgIds,
} from "@/lib/auth/scope";
import type { DepotInfo } from "@/lib/auth/active-org";
import type { SessionContext, SessionScope } from "@/types/database";

const depots: DepotInfo[] = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Depot Süd", isHead: false, federal_state: "BY" },
];
/** Человек без членства в головной: два депо, головной в списке нет. */
const twoDepots: DepotInfo[] = [
  { id: "N", name: "Depot Nord", isHead: false, federal_state: null },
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
    // 12.10: головная сама включает вид фирмы; кука тут ничего не решает.
    expect(s).toEqual({ all: true, eligible: true, viaHead: true, pick: false, orgIds: ["H", "S"], access: expect.any(Object) });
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

  it("в депо у человека с головной вида фирмы нет — ни с кукой, ни без; отдельного пункта тоже", () => {
    for (const cookie of [null, "all"]) {
      expect(
        resolveScope({
          cookie,
          depots,
          observerMode: false,
          activeOrgId: "S",
          memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
        }),
      ).toEqual({ all: false, eligible: true, pick: false });
    }
  });

  it("головная активна — вид фирмы без куки (viaHead)", () => {
    const s = resolveScope({
      cookie: null,
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })],
    });
    expect(s).toMatchObject({ all: true, viaHead: true, pick: false, orgIds: ["H", "S"] });
  });

  it("без членства в головной — отдельный пункт по куке, вид «только смотреть»", () => {
    const base = { depots: twoDepots, observerMode: false, activeOrgId: "S", memberships: [m("S", { fleet: "view" }), m("N", { fleet: "view" })] };
    expect(resolveScope({ ...base, cookie: null })).toEqual({ all: false, eligible: true, pick: true });
    expect(resolveScope({ ...base, cookie: "x" })).toEqual({ all: false, eligible: true, pick: true });
    const s = resolveScope({ ...base, cookie: "all" });
    expect(s).toEqual({ all: true, eligible: true, viaHead: false, pick: true, orgIds: ["N", "S"], access: expect.any(Object) });
    expect(isPickScope({ scope: s })).toBe(true);
    expect(scopePickable({ scope: s })).toBe(true);
  });

  it("isPickScope / scopePickable: в «Hauptstandort» правка не закрыта и отдельного пункта нет", () => {
    const s = resolveScope({ cookie: "all", depots, observerMode: false, activeOrgId: "H", memberships: [m("H", { fleet: "edit" }), m("S", { fleet: "edit" })] });
    expect(isAllScope(sessionWith(s, "H"))).toBe(true);
    expect(isPickScope({ scope: s })).toBe(false);
    expect(scopePickable({ scope: s })).toBe(false);
  });

  it("companyViewLabel: головная (своё название или «Hauptstandort»), без неё — подпись пункта", () => {
    expect(companyViewLabel({ depots }, "Hauptstandort", "Meine Standorte")).toBe("Hauptstandort");
    expect(companyViewLabel({ depots: [{ ...depots[0], name: "Zentrale" }, depots[1]] }, "Hauptstandort", "Meine Standorte")).toBe("Zentrale");
    expect(companyViewLabel({ depots: twoDepots }, "Hauptstandort", "Meine Standorte")).toBe("Meine Standorte");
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

  it("право «Отчёты» без автопарка и кадров — метка есть (бухгалтер, I1)", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { reports: "view" }), m("S", { reports: "view" })],
    });
    expect(s.all).toBe(true);
    expect(scopeOrgIds(sessionWith(s, "H"), "reports")).toEqual(["H", "S"]);
    expect(
      resolveScope({ cookie: null, depots, observerMode: false, activeOrgId: "S", memberships: [m("H", { reports: "view" }), m("S", {})] }),
    ).toEqual({ all: false, eligible: true, pick: false });
  });

  it("ignored: no fleet, no hr and no reports anywhere", () => {
    const s = resolveScope({
      cookie: "all",
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { inspection: "edit" }), m("S", { inspection: "edit" })],
    });
    expect(s).toEqual({ all: false, eligible: false });
  });

  it("одно право «Топливо» тоже даёт вид фирмы (05.11: реестр карт на все депо)", () => {
    const s = resolveScope({
      cookie: null,
      depots,
      observerMode: false,
      activeOrgId: "H",
      memberships: [m("H", { fuel: "edit" }), m("S", { fuel: "edit" })],
    });
    expect(s.all).toBe(true);
    expect(scopeOrgIds(sessionWith(s, "H"), "fuel")).toEqual(["H", "S"]);
  });

  it("одно «Топливо» без членства в головной — пункта «Мои локации» нет (топливо там закрыто)", () => {
    const s = resolveScope({
      cookie: "all",
      depots: twoDepots,
      observerMode: false,
      activeOrgId: twoDepots[0].id,
      memberships: twoDepots.map((d) => m(d.id, { fuel: "edit" })),
    });
    expect(s.all).toBe(false);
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

  it("ignored: cookie other than 'all' — у человека без головной вид по куке не включается", () => {
    const s = resolveScope({
      cookie: "x",
      depots: twoDepots,
      observerMode: false,
      activeOrgId: "S",
      memberships: [m("N", { fleet: "view" }), m("S", { fleet: "view" })],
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

const UUID = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

describe("allScopePathAllowed — что открыто в «Все локации»", () => {
  it("списки, отчёты, хаб, личное, служебные и кабинет — да", () => {
    for (const ok of [
      "/fleet",
      "/employees",
      "/reports",
      "/reports/headcount",
      "/reports/fuel",
      "/reports/vehicle",
      "/reports/employee",
      "/tools",
      "/settings",
      "/settings/profile",
      "/chat",
      "/reminders",
      "/locations/pick",
      "/locations/open",
      "/platform",
      "/platform/x",
      // Инвентарь компании (08.10): реестр и места общие на фирму.
      "/inventory",
      "/inventory/places",
      `/inventory/${UUID}`,
      // QR-наклейка «Инвентаря» (08.10): решает сама и ведёт в локацию вещи.
      `/i/${UUID}`,
      "/i/AB12CD",
    ]) {
      expect(allScopePathAllowed(ok), ok).toBe(true);
    }
  });
  it("карточки, разделы по депо и подстраницы хабов — нет", () => {
    for (const bad of [
      `/fleet/${UUID}`,
      "/fleet/usage",
      `/employees/${UUID}`,
      "/worktime",
      "/tools/x",
      "/settings/team",
      "/settings/depots",
      "/scheduling",
      "/cards",
      "/workshop",
      "/kepgeo",
      "/daily/tours",
    ]) {
      expect(allScopePathAllowed(bad), bad).toBe(false);
    }
  });
  it("префикс только по границе сегмента", () => {
    expect(allScopePathAllowed("/fleetx")).toBe(false);
    expect(allScopePathAllowed("/reportsx")).toBe(false);
    expect(allScopePathAllowed("/platformx")).toBe(false);
    expect(allScopePathAllowed("/i")).toBe(false);
    expect(allScopePathAllowed("/impressum")).toBe(false);
    expect(allScopePathAllowed("/inventoryx")).toBe(false);
  });
});

describe("ссылки «Выбери локацию» и входа в депо", () => {
  it("locationsOpenHref кодирует путь с query", () => {
    expect(locationsOpenHref("S", "/fleet/1?tab=a&b=c")).toBe(
      "/locations/open?org=S&to=%2Ffleet%2F1%3Ftab%3Da%26b%3Dc",
    );
  });
  it("pickHref кодирует next", () => {
    expect(pickHref("/worktime?week=2026-W41")).toBe("/locations/pick?next=%2Fworktime%3Fweek%3D2026-W41");
  });
});

describe("scopeTarget — куда вести после служебной страницы", () => {
  it("свой путь — с query", () => {
    expect(scopeTarget("/fleet/1?tab=docs", "/tools")).toBe("/fleet/1?tab=docs");
  });
  it("чужой адрес и мусор — запасной", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "", null, undefined, 42]) {
      expect(scopeTarget(bad, "/tools")).toBe("/tools");
    }
  });
  it("служебные /locations/* — запасной (иначе цепочка переходов)", () => {
    expect(scopeTarget("/locations/pick?next=/x", "/tools")).toBe("/tools");
    expect(scopeTarget("/locations/open?org=S&to=/x", "/fleet")).toBe("/fleet");
    expect(scopeTarget("/locations", "/fleet")).toBe("/fleet");
  });
});

describe("resolveLocationsOpen — вход в депо из общего режима", () => {
  const base = { depotIds: ["H", "S"], observer: false, home: "/fleet" };
  it("своё депо и свой путь — туда, с query", () => {
    expect(resolveLocationsOpen({ ...base, org: "S", to: "/fleet/1?tab=docs" })).toEqual({
      ok: true,
      orgId: "S",
      to: "/fleet/1?tab=docs",
    });
  });
  it("без to или с чужим to — домой", () => {
    expect(resolveLocationsOpen({ ...base, org: "S", to: null })).toEqual({ ok: true, orgId: "S", to: "/fleet" });
    expect(resolveLocationsOpen({ ...base, org: "S", to: "//evil.com" })).toEqual({ ok: true, orgId: "S", to: "/fleet" });
  });
  it("депо не из своих — отказ", () => {
    expect(resolveLocationsOpen({ ...base, org: "X", to: "/fleet" })).toEqual({ ok: false });
    expect(resolveLocationsOpen({ ...base, org: null, to: "/fleet" })).toEqual({ ok: false });
    expect(resolveLocationsOpen({ ...base, org: "", to: "/fleet" })).toEqual({ ok: false });
  });
  it("наблюдатель — отказ, даже своё депо", () => {
    expect(resolveLocationsOpen({ ...base, observer: true, org: "S", to: "/fleet" })).toEqual({ ok: false });
  });
});

const rights = (...mods: string[]) => (m: string) => mods.includes(m);
const fleet = rights("fleet", "hr");
const hr = rights("hr", "reports");

describe("allScopeLanding — куда после включения «Все локации»", () => {
  it("ни автопарка, ни кадров, есть «Отчёты» — на /reports (I1); иначе как прежде", () => {
    expect(allScopeLanding("/worktime", rights("reports"))).toBe("/reports");
    expect(allScopeLanding(undefined, rights("reports", "fuel"))).toBe("/reports");
    expect(allScopeLanding(undefined, rights("hr"))).toBe("/employees");
    expect(allScopeLanding(undefined, rights("fleet", "reports"))).toBe("/fleet");
    expect(allScopeLanding(undefined, rights())).toBe("/employees");
  });

  it("страница открыта в общем режиме — остаёмся, без query", () => {
    expect(allScopeLanding("/employees?q=x", fleet)).toBe("/employees");
    expect(allScopeLanding("/reports/headcount", hr)).toBe("/reports/headcount");
    expect(allScopeLanding(`/reports/headcount?id=${UUID}`, hr)).toBe("/reports/headcount");
  });

  it("фильтры списков /fleet и /employees остаются, прочее из query — нет (/qa 08.10, U4)", () => {
    expect(allScopeLanding("/fleet?loc=S&stage=active&fuel=electric", fleet)).toBe("/fleet?loc=S&stage=active&fuel=electric");
    expect(allScopeLanding(`/fleet?stage=active&id=${UUID}&q=x`, fleet)).toBe("/fleet?stage=active");
    expect(allScopeLanding("/employees?status=sick&loc=S&edit=1", fleet)).toBe("/employees?status=sick&loc=S");
    // Фильтр чужого списка не переносится.
    expect(allScopeLanding("/employees?stage=active", fleet)).toBe("/employees");
    // Длинное значение — не фильтр, а мусор.
    expect(allScopeLanding(`/fleet?loc=${"x".repeat(100)}`, fleet)).toBe("/fleet");
  });
  it("страница по депо или мусор — список по правам", () => {
    expect(allScopeLanding("/worktime", fleet)).toBe("/fleet");
    expect(allScopeLanding(`/fleet/${UUID}`, hr)).toBe("/employees");
    expect(allScopeLanding("//evil.com", fleet)).toBe("/fleet");
    expect(allScopeLanding(undefined, hr)).toBe("/employees");
    expect(allScopeLanding("/locations/pick", fleet)).toBe("/fleet");
  });
});

describe("«← Все локации» на списке в одной локации (/qa 08.10, U4)", () => {
  const depots = [
    { id: "H", name: "", isHead: true, federal_state: null },
    { id: "S", name: "Süd", isHead: false, federal_state: null },
  ];
  const s = (scope: SessionContext["scope"]) => ({ scope, depots }) as Pick<SessionContext, "scope" | "depots">;

  it("одна локация, общий вид доступен, ?loc= своего депо — да", () => {
    expect(backToAllShown(s({ all: false, eligible: true }), "S")).toBe(true);
  });
  it("без ?loc=, чужое депо, общий вид недоступен или уже включён — нет", () => {
    expect(backToAllShown(s({ all: false, eligible: true }), undefined)).toBe(false);
    expect(backToAllShown(s({ all: false, eligible: true }), "X")).toBe(false);
    expect(backToAllShown(s({ all: false, eligible: false }), "S")).toBe(false);
    expect(backToAllShown(s({ all: true, eligible: true, orgIds: ["H", "S"], access: {} }), "S")).toBe(false);
  });
  it("listStayOn: путь списка с его query; общий вид из него оставит только фильтры", () => {
    const stay = listStayOn("/fleet", { loc: "S", stage: "active", x: ["a", "b"] });
    expect(stay).toBe("/fleet?loc=S&stage=active");
    expect(allScopeLanding(stay, fleet)).toBe("/fleet?loc=S&stage=active");
    expect(listStayOn("/employees", {})).toBe("/employees");
  });
});

describe("isStaleScope — протухшая метка (/qa 08.10, T2)", () => {
  it("кука «all», а общий вид не принят — протухла", () => {
    expect(isStaleScope("all", { all: false, eligible: false })).toBe(true);
  });
  it("общий вид принят, куки нет или она другая — нет", () => {
    expect(isStaleScope("all", { all: true, eligible: true, orgIds: [], access: {} })).toBe(false);
    expect(isStaleScope(undefined, { all: false, eligible: false })).toBe(false);
    expect(isStaleScope("x", { all: false, eligible: true })).toBe(false);
  });
  it("вид фирмы включила головная, а кука осталась — снимаем: proxy по ней увёл бы разделы на «Выбери локацию»", () => {
    expect(isStaleScope("all", { all: true, eligible: true, viaHead: true, pick: false, orgIds: [], access: {} })).toBe(true);
    expect(isStaleScope(undefined, { all: true, eligible: true, viaHead: true, pick: false, orgIds: [], access: {} })).toBe(false);
  });
});
