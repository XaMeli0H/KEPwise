import { describe, expect, it } from "vitest";
import { defaultEmployeeSections, employeeDossierQuery } from "./dossier-query";
import { EMPLOYEE_SECTIONS, parseEmployeeDossierParams } from "./params";

const E = "3f1c2a8e-7b1d-4c2e-9a10-000000000001";
const ALL = { incidents: true, sickLeave: true, personal: true };

const state = {
  employeeId: E,
  periodMode: "range" as const,
  from: "2026-01-01",
  to: "2026-06-30",
  locale: "de",
  format: "xlsx" as const,
  names: true,
  sections: ["fines", "timeline", "absences"] as const,
};

describe("employeeDossierQuery", () => {
  it("адрес формы маршрут читает ровно так же", () => {
    const parsed = parseEmployeeDossierParams(new URLSearchParams(employeeDossierQuery(state, EMPLOYEE_SECTIONS)), "ru", ALL);
    expect(parsed).toEqual({
      employeeId: E,
      period: { from: "2026-01-01", to: "2026-06-30" },
      locale: "de",
      format: "xlsx",
      showNames: true,
      sections: ["timeline", "absences", "fines"],
    });
  });
  it("«вся история» дат в адрес не кладёт, даже если поля заполнены", () => {
    const qs = employeeDossierQuery({ ...state, periodMode: "all" }, EMPLOYEE_SECTIONS);
    expect(qs).not.toContain("from=");
    expect(qs).not.toContain("to=");
  });
  it("по умолчанию отмечено всё, кроме внутреннего: штрафы и ДТП наружу — только галочкой", () => {
    expect(defaultEmployeeSections(EMPLOYEE_SECTIONS)).toEqual(["timeline", "absences", "handovers", "documents", "briefings"]);
  });
});
