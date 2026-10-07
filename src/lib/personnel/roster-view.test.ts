// Чистые части общего загрузчика списка сотрудников (ПК 03.10, задача 4):
// тег статуса строки и право на колонку списка — то же, что гард /employees.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { employeesListRight, loadEmployeeRoster, rosterTags } from "./roster-view";
import { DOCUMENT_EXPIRY_WARN_DAYS, documentStatus } from "@/lib/personnel/documents";
import { absentEmployeesInRange } from "@/lib/scheduling/absence";
import { addDays } from "@/lib/tourenplanung/week";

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
    scope: { all: false, eligible: false },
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

// Фильтры по датам в загрузчике (T-4, 04.10) обязаны давать то же, что чистые
// функции на всём списке: сторож на фикстуре — предикат запроса против правила.
describe("loadEmployeeRoster — фильтры по датам совпадают с правилами", () => {
  const today = "2026-10-04";

  it("документы: expires_on ≤ today + 60 ⟺ documentStatus expired/expiring", () => {
    const dates = [null, "2026-01-01", "2026-10-03", today, "2026-12-03", "2026-12-04", "2027-05-01"];
    const cutoff = addDays(today, DOCUMENT_EXPIRY_WARN_DAYS);
    for (const d of dates) {
      const byQuery = d !== null && d <= cutoff;
      const st = documentStatus(d, today);
      expect(byQuery, String(d)).toBe(st === "expired" || st === "expiring");
    }
  });

  it("отсутствия: starts_on ≤ today и (ends_on ≥ today или без конца) ⟺ absentEmployeesInRange(today, today)", () => {
    const periods = [
      { employee_id: "past", starts_on: "2026-09-01", ends_on: "2026-10-03" },
      { employee_id: "ends-today", starts_on: "2026-09-30", ends_on: today },
      { employee_id: "starts-today", starts_on: today, ends_on: "2026-10-10" },
      { employee_id: "future", starts_on: "2026-10-05", ends_on: "2026-10-10" },
      { employee_id: "open", starts_on: "2026-09-20", ends_on: null },
      { employee_id: "open-future", starts_on: "2026-10-06", ends_on: null },
    ];
    const byQuery = periods.filter((p) => p.starts_on <= today && (p.ends_on === null || p.ends_on >= today));
    expect(absentEmployeesInRange(byQuery, today, today)).toEqual(absentEmployeesInRange(periods, today, today));
    expect([...absentEmployeesInRange(periods, today, today)].sort()).toEqual(["ends-today", "open", "starts-today"]);
  });
});

// Второй слой (M-1, 04.10): загрузчик сам отказывает без права на список —
// до первого запроса к базе.
describe("loadEmployeeRoster — без права на список", () => {
  it("сессия без права → Forbidden", async () => {
    await expect(loadEmployeeRoster(sessionWith({ scheduling: "edit" }))).rejects.toMatchObject({ name: "ActionError", digest: "Forbidden" });
  });
});
