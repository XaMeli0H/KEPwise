import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { allowedReportOrgIds, canExportReports, canOpenHeadcount, chooseExportReader } from "./report-access";

function session(over: Partial<SessionContext> & { access?: Record<string, string>; owner?: boolean }): SessionContext {
  const { access = {}, owner = false, ...rest } = over;
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "org-head" } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: null, company: { id: "org-head" } as never,
    depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }],
    scope: { all: false, eligible: false },
    ...rest,
  } as SessionContext;
}

describe("canExportReports", () => {
  it("владелец и админ — всегда", () => {
    expect(canExportReports(session({ owner: true }))).toBe(true);
    expect(canExportReports(session({ access: { admin: "edit" } }))).toBe(true);
  });
  it("право reports на просмотр открывает", () => {
    expect(canExportReports(session({ access: { reports: "view" } }))).toBe(true);
  });
  it("права модулей без reports — нет", () => {
    expect(canExportReports(session({ access: { fleet: "edit", fuel: "edit", insurance: "edit" } }))).toBe(false);
  });
  it("провайдер-наблюдатель — нет, в сессии поддержки — да", () => {
    expect(canExportReports(session({ membership: null, isPlatformAdmin: true, observerMode: true }))).toBe(false);
    expect(canExportReports(session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true }))).toBe(true);
  });
  it("без членства и не провайдер — нет", () => {
    expect(canExportReports(session({ membership: null }))).toBe(false);
  });
  it("reports: edit — тоже открывает (сервер понижает до view при записи, чтение допускает оба)", () => {
    expect(canExportReports(session({ access: { reports: "edit" } }))).toBe(true);
  });
  it("платформенный админ в СВОЕЙ организации (не наблюдатель) — обычная ветка членства (round 1)", () => {
    // observerMode=false, supportMode=false — но есть собственное членство с правом.
    expect(
      canExportReports(session({ isPlatformAdmin: true, observerMode: false, supportMode: false, access: { reports: "view" } })),
    ).toBe(true);
    // Своё членство есть, но без reports/owner/admin — как у любого сотрудника.
    expect(
      canExportReports(session({ isPlatformAdmin: true, observerMode: false, supportMode: false, access: { fleet: "edit" } })),
    ).toBe(false);
  });
});

describe("allowedReportOrgIds", () => {
  it("человек — локации, где он состоит", () => {
    const s = session({ access: { reports: "view" }, depots: [
      { id: "d-sud", name: "Süd", isHead: false, federal_state: null },
    ] });
    expect(allowedReportOrgIds(s)).toEqual(["d-sud"]);
  });
  it("провайдер в сессии поддержки — только организация сессии", () => {
    const s = session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true,
      organization: { id: "d-sud" } as never,
      depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }, { id: "d-sud", name: "Süd", isHead: false, federal_state: null }] });
    expect(allowedReportOrgIds(s)).toEqual(["d-sud"]);
  });
  it("провайдер-наблюдатель — пусто", () => {
    expect(allowedReportOrgIds(session({ membership: null, isPlatformAdmin: true, observerMode: true }))).toEqual([]);
  });
  it("провайдер-наблюдатель без активной организации — тоже пусто", () => {
    expect(
      allowedReportOrgIds(session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true, organization: null })),
    ).toEqual([]);
  });
  it("владелец/админ с несколькими локациями — все свои", () => {
    const s = session({
      owner: true,
      depots: [
        { id: "org-head", name: "", isHead: true, federal_state: null },
        { id: "d-sud", name: "Süd", isHead: false, federal_state: null },
        { id: "d-nord", name: "Nord", isHead: false, federal_state: null },
      ],
    });
    expect(allowedReportOrgIds(s)).toEqual(["org-head", "d-sud", "d-nord"]);
  });
  it("платформенный админ в своей организации (не наблюдатель) — как у обычного члена", () => {
    const s = session({
      isPlatformAdmin: true, observerMode: false, supportMode: false,
      access: { reports: "view" },
      depots: [
        { id: "org-head", name: "", isHead: true, federal_state: null },
        { id: "d-sud", name: "Süd", isHead: false, federal_state: null },
      ],
    });
    expect(allowedReportOrgIds(s)).toEqual(["org-head", "d-sud"]);
  });
});

describe("chooseExportReader", () => {
  it("право модуля — обычный клиент (RLS как сейчас)", () => {
    expect(chooseExportReader(session({ access: { fuel: "view" } }), "fuel")).toBe("user");
  });
  it("админ — обычный клиент", () => {
    expect(chooseExportReader(session({ access: { admin: "edit" } }), "fuel")).toBe("user");
  });
  it("только reports — сервисный ключ", () => {
    expect(chooseExportReader(session({ access: { reports: "view" } }), "fuel")).toBe("service");
  });
  it("ни того ни другого — отказ", () => {
    expect(chooseExportReader(session({ access: { hr: "edit" } }), "fuel")).toBe("forbidden");
  });
  it("провайдер — обычный клиент: больничные закрывает RLS 038, а не код", () => {
    expect(chooseExportReader(session({ membership: null, isPlatformAdmin: true, supportMode: true }), "scheduling")).toBe("user");
  });
  it("активная организация вне разрешённых локаций — отказ сервисному читателю", () => {
    const s = session({ access: { reports: "view" }, organization: { id: "d-other" } as never });
    expect(chooseExportReader(s, "fuel")).toBe("forbidden");
  });
  it("нет активной организации — отказ", () => {
    expect(chooseExportReader(session({ organization: null }), "fuel")).toBe("forbidden");
  });
  it("наблюдатель провайдера без сессии поддержки — отказ целиком (round 1, находка ревью)", () => {
    // hasModuleAccess(session, "fleet") сама по себе вернула бы true для любого
    // isPlatformAdmin — этот тест ловит именно то, что chooseExportReader не
    // пускает наблюдателя через эту лазейку, когда сессии поддержки нет.
    const s = session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: false });
    expect(chooseExportReader(s, "fleet")).toBe("forbidden");
    expect(chooseExportReader(s, "scheduling")).toBe("forbidden");
  });
  it("наблюдатель провайдера В сессии поддержки — обычный клиент", () => {
    const s = session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true });
    expect(chooseExportReader(s, "fleet")).toBe("user");
  });
  it("платформенный админ в своей организации (не наблюдатель) — обычный клиент независимо от reports", () => {
    // isAdmin(session) (= canAdmin) уже пускает платформенного админа как
    // «своего» в организации, где он не наблюдатель (session.ts:211-218) — это
    // не относится к округу 1, ветка reports тут просто не успевает сработать.
    const s = session({ isPlatformAdmin: true, observerMode: false, supportMode: false, access: { reports: "view" } });
    expect(chooseExportReader(s, "fuel")).toBe("user");
  });
});

describe("canOpenHeadcount — пункт «Численность персонала» в «⋯» сотрудников", () => {
  it("право hr на просмотр — да", () => {
    expect(canOpenHeadcount(session({ access: { hr: "view" } }))).toBe(true);
  });
  it("только «Отчёты» — да", () => {
    expect(canOpenHeadcount(session({ access: { reports: "view" } }))).toBe(true);
  });
  it("только «Автопарк» — нет: страница сотрудников ему открыта, экран отчёта — нет", () => {
    expect(canOpenHeadcount(session({ access: { fleet: "edit" } }))).toBe(false);
  });
  it("владелец — да", () => {
    expect(canOpenHeadcount(session({ owner: true }))).toBe(true);
  });
});
