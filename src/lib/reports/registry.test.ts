import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { REPORTS, showReportsHub, visibleReports } from "./registry";

function s(access: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u", email: "", profile: null, membership: { is_owner: false, module_access: access } as never,
    organization: { id: "o" } as never, isPlatformAdmin: false, observerMode: false, supportMode: false,
    supportExpiresAt: null, billing: null, company: { id: "o" } as never,
    depots: [{ id: "o", name: "", isHead: true, federal_state: null }], ...extra,
  } as SessionContext;
}

describe("реестр отчётов", () => {
  it("у каждой строки ключи названия и описания, у живой — ссылка", () => {
    for (const r of REPORTS) {
      expect(r.titleKey).toBeTruthy();
      expect(r.descKey).toBeTruthy();
      if (!r.soon) expect(r.href).toBeTruthy();
    }
  });
  it("право «Отчёты» видит всё", () => {
    expect(visibleReports(s({ reports: "view" })).map((r) => r.id)).toEqual(REPORTS.map((r) => r.id));
  });
  it("право одного модуля — только его выгрузка, без досье", () => {
    expect(visibleReports(s({ fuel: "view" })).map((r) => r.id)).toEqual(["fuel_export"]);
  });
  it("нет ни reports, ни модулей с выгрузкой — хаба нет", () => {
    expect(showReportsHub(s({ inspection: "edit" }))).toBe(false);
  });
  it("провайдер-наблюдатель видит хаб (строки с пометкой «в сессии поддержки»)", () => {
    expect(showReportsHub(s({}, { membership: null, isPlatformAdmin: true, observerMode: true }))).toBe(true);
  });
});
