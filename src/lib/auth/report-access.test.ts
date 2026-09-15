import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { allowedReportOrgIds, canExportReports, chooseExportReader } from "./report-access";

function session(over: Partial<SessionContext> & { access?: Record<string, string>; owner?: boolean }): SessionContext {
  const { access = {}, owner = false, ...rest } = over;
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "org-head" } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: null, company: { id: "org-head" } as never,
    depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }],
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
});
