// Чистые части общего загрузчика списка сотрудников (ПК 03.10, задача 4):
// тег статуса строки и право на колонку списка — то же, что гард /employees.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { employeesImportRight, employeesListRight, rosterTags } from "./roster-view";

function sessionWith(modules: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u1",
    email: "u@x",
    profile: null,
    membership: {
      organization_id: "org-1",
      user_id: "u1",
      is_owner: false,
      is_active: true,
      module_access: modules,
    } as unknown as SessionContext["membership"],
    organization: { id: "org-1", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    supportExpiresAt: null,
    billing: null,
    company: null,
    depots: [],
    companies: [],
    ...extra,
  };
}

describe("rosterTags", () => {
  const onSick = new Set(["s"]);
  const onVacation = new Set(["v", "s"]);
  it("больничный важнее отпуска, иначе отпуск, иначе доступен", () => {
    expect(rosterTags("s", onSick, onVacation)).toEqual(["sick"]);
    expect(rosterTags("v", onSick, onVacation)).toEqual(["vacation"]);
    expect(rosterTags("a", onSick, onVacation)).toEqual(["available"]);
  });
});

describe("employeesListRight", () => {
  it("админ, только hr, только fleet — колонка есть", () => {
    expect(employeesListRight(sessionWith({ admin: "edit" }))).toBe(true);
    expect(employeesListRight(sessionWith({ hr: "edit" }))).toBe(true);
    expect(employeesListRight(sessionWith({ hr: "view" }))).toBe(true);
    expect(employeesListRight(sessionWith({ fleet: "view" }))).toBe(true);
  });
  it("только scheduling, только fuel — колонки нет", () => {
    expect(employeesListRight(sessionWith({ scheduling: "edit" }))).toBe(false);
    expect(employeesListRight(sessionWith({ fuel: "edit" }))).toBe(false);
    expect(employeesListRight(sessionWith({}))).toBe(false);
  });
});

describe("employeesImportRight", () => {
  it("как гард /import: admin, fleet, fuel — да; только hr — нет", () => {
    expect(employeesImportRight(sessionWith({ admin: "edit" }))).toBe(true);
    expect(employeesImportRight(sessionWith({ fleet: "view" }))).toBe(true);
    expect(employeesImportRight(sessionWith({ fuel: "view" }))).toBe(true);
    expect(employeesImportRight(sessionWith({ hr: "edit" }))).toBe(false);
  });
});
