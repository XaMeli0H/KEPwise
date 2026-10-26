import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { allowedImportSections, templateSheetsFor } from "./template-access";

function session(over: Partial<SessionContext> & { access?: Record<string, string>; owner?: boolean }): SessionContext {
  const { access = {}, owner = false, ...rest } = over;
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "org-head", parent_id: null } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: null, company: { id: "org-head" } as never,
    depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }],
    companies: [],
    scope: { all: false, eligible: false },
    ...rest,
  } as SessionContext;
}

describe("templateSheetsFor — гард шаблона импорта (спек 02.10 § 4)", () => {
  it("только «топливо»: лист сотрудников по адресу — отказ", () => {
    const fuel = session({ access: { fuel: "edit" } });
    expect(templateSheetsFor(fuel, "employees")).toBeNull();
    expect(templateSheetsFor(fuel, "vehicles")).toBeNull();
    expect(templateSheetsFor(fuel, "cards")).toEqual(["cards"]);
  });

  it("без ?sheet — только свои листы, не все", () => {
    expect(templateSheetsFor(session({ access: { fuel: "edit" } }), null)).toEqual(["cards"]);
    expect(templateSheetsFor(session({ access: { fleet: "edit", hr: "edit" } }), null)).toEqual(["employees", "vehicles"]);
    expect(templateSheetsFor(session({ owner: true }), null)).toEqual(["employees", "vehicles", "cards", "inventory", "fines"]);
  });

  it("неизвестный ?sheet — свои листы, как без параметра", () => {
    expect(templateSheetsFor(session({ access: { fleet: "edit" } }), "nonsense")).toEqual(["vehicles"]);
  });

  it("только просмотр — файла нет: шаблон по праву записи, как в мастере", () => {
    expect(templateSheetsFor(session({ access: { fleet: "view", hr: "view", fuel: "view" } }), null)).toBeNull();
  });

  it("наблюдатель провайдера без сессии поддержки — отказ, в сессии — все листы", () => {
    const observer = { membership: null, isPlatformAdmin: true, observerMode: true };
    expect(templateSheetsFor(session(observer), null)).toBeNull();
    expect(templateSheetsFor(session(observer), "employees")).toBeNull();
    expect(templateSheetsFor(session({ ...observer, supportMode: true }), null)).toEqual([
      "employees",
      "vehicles",
      "cards",
      "inventory",
      "fines",
    ]);
  });

  it("без активной организации — отказ", () => {
    expect(templateSheetsFor(session({ owner: true, organization: null }), null)).toBeNull();
  });

  it("только «Инвентарь: правка» — лист Inventar и ничего больше (225)", () => {
    const inv = session({ access: { inventory: "edit" } });
    expect(allowedImportSections(inv)).toEqual(["inventory"]);
    expect(templateSheetsFor(inv, null)).toEqual(["inventory"]);
    expect(templateSheetsFor(inv, "employees")).toBeNull();
    // Просмотр «Инвентаря» листа не даёт: шаблон несёт данные и ведёт к записи.
    expect(templateSheetsFor(session({ access: { inventory: "view", fleet: "edit" } }), "inventory")).toBeNull();
  });

  it("мастер и маршрут — одно правило", () => {
    expect(allowedImportSections(session({ access: { fuel: "edit", scheduling: "edit" } }))).toEqual(["cards", "leaves"]);
  });
});

describe("allowedImportSections — штрафы", () => {
  it("лист штрафов — по праву правки «ДТП и штрафы»", () => {
    expect(allowedImportSections(session({ access: { incidents: "edit" } }))).toContain("fines");
    expect(allowedImportSections(session({ access: { incidents: "view" } }))).not.toContain("fines");
    expect(templateSheetsFor(session({ access: { incidents: "edit" } }), "fines")).toEqual(["fines"]);
    expect(templateSheetsFor(session({ access: { fleet: "edit" } }), "fines")).toBeNull();
  });
});

describe("мастер /import: только штрафы для редактора «ДТП и штрафы»", () => {
  it("с правом incidents: edit видит один лист — fines", () => {
    expect(allowedImportSections(session({ access: { incidents: "edit" } }))).toEqual(["fines"]);
  });
});
