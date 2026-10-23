import { describe, expect, it } from "vitest";
import { allowedEmployeeSections, EMPLOYEE_SECTIONS, parseEmployeeDossierParams } from "./params";

const q = (s: string) => new URLSearchParams(s);
const E = "3f1c2a8e-7b1d-4c2e-9a10-000000000001";
const ALL = { incidents: true, sickLeave: true, personal: true };
const NO_INC = { incidents: false, sickLeave: true, personal: true };

describe("parseEmployeeDossierParams", () => {
  it("минимум — сотрудник: вся история, PDF, без имён, язык по умолчанию, ни одного раздела", () => {
    expect(parseEmployeeDossierParams(q(`employee=${E}`), "ru", ALL)).toEqual({
      employeeId: E, period: { from: null, to: null }, locale: "de", format: "pdf",
      showNames: false, sections: [],
    });
  });
  it("разделы в порядке реестра, неизвестные отбрасываются", () => {
    const p = parseEmployeeDossierParams(q(`employee=${E}&sections=documents,timeline,bogus,fines`), "de", ALL);
    expect("error" in p ? null : p.sections).toEqual(["timeline", "fines", "documents"]);
  });
  it("без права «ДТП и штрафы» разделов штрафов и ДТП нет ВОВСЕ, даже если их просят адресом", () => {
    const p = parseEmployeeDossierParams(q(`employee=${E}&sections=timeline,fines,accidents,absences`), "de", NO_INC);
    expect("error" in p ? null : p.sections).toEqual(["timeline", "absences"]);
    expect(allowedEmployeeSections(NO_INC)).not.toContain("fines");
    expect(allowedEmployeeSections(ALL)).toContain("accidents");
  });
  it("кривой id сотрудника, дата или «с» позже «по» — ошибка", () => {
    expect(parseEmployeeDossierParams(q("employee=abc"), "de", ALL)).toEqual({ error: "employee" });
    expect(parseEmployeeDossierParams(q(`employee=${E}&from=2026-13-01`), "de", ALL)).toEqual({ error: "period" });
    expect(parseEmployeeDossierParams(q(`employee=${E}&from=2026-09-02&to=2026-09-01`), "de", ALL)).toEqual({ error: "period" });
  });
  it("несуществующий день календаря — ошибка периода", () => {
    expect(parseEmployeeDossierParams(q(`employee=${E}&from=2026-02-31`), "de", ALL)).toEqual({ error: "period" });
    const leap = parseEmployeeDossierParams(q(`employee=${E}&from=2028-02-29`), "de", ALL);
    expect("error" in leap ? leap : leap.period.from).toBe("2028-02-29");
  });
  it("неизвестный формат — ошибка", () => {
    expect(parseEmployeeDossierParams(q(`employee=${E}&format=docx`), "de", ALL)).toEqual({ error: "format" });
  });
  it("язык только из шести", () => {
    const p = parseEmployeeDossierParams(q(`employee=${E}&locale=fr`), "pl", ALL);
    // Досье всегда по-немецки (23.10): ни язык из адреса, ни язык человека его не меняют.
    expect("error" in p ? null : p.locale).toBe("de");
  });
  it("реестр разделов: внутренние — штрафы и ДТП; личным помечено всё, кроме инструктажей", () => {
    expect(EMPLOYEE_SECTIONS.filter((s) => s.internal).map((s) => s.id)).toEqual(["fines", "accidents"]);
    expect(EMPLOYEE_SECTIONS.filter((s) => !s.personal).map((s) => s.id)).toEqual(["briefings"]);
  });
});
