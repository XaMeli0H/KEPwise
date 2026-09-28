import { describe, it, expect } from "vitest";
import { COMPLIANCE_REFERENCE } from "./compliance-reference";
import { TOOLS } from "./tools";

describe("COMPLIANCE_REFERENCE", () => {
  it("содержит ключевые факты цикла Krankenkasse и § 2a (PQ-KEP)", () => {
    expect(COMPLIANCE_REFERENCE).toContain("Krankenkasse");
    expect(COMPLIANCE_REFERENCE).toContain("КАЖДЫЕ 3 МЕСЯЦА");
    expect(COMPLIANCE_REFERENCE).toContain("§ 2a");
  });

  it("покрывает все 10 Nachweise PQ-KEP и сборы", () => {
    expect(COMPLIANCE_REFERENCE).toContain("Handelsregisterauszug");
    expect(COMPLIANCE_REFERENCE).toContain("Güterkraftverkehrslizenz");
    expect(COMPLIANCE_REFERENCE).toContain("Grundbeitrag");
  });

  it("покрывает обязательную регистрацию по PostG: штраф, сроки, § 6", () => {
    expect(COMPLIANCE_REFERENCE).toContain("Anbieterverzeichnis");
    expect(COMPLIANCE_REFERENCE).toContain("500 000 €");
    expect(COMPLIANCE_REFERENCE).toContain("20.07.2026");
    expect(COMPLIANCE_REFERENCE).toContain("18.08.2026");
    expect(COMPLIANCE_REFERENCE).toContain("31.03.2027");
    expect(COMPLIANCE_REFERENCE).toContain("§ 6 Abs. 4");
  });

  it("не выдаёт PQ-KEP за Zuverlässigkeitsnachweis BNetzA (сверка права 28.09: не подтверждено)", () => {
    expect(COMPLIANCE_REFERENCE).toContain("НЕ считать Zuverlässigkeitsnachweis");
    expect(COMPLIANCE_REFERENCE).not.toContain("с высокой вероятностью");
  });

  it("компактный — держим справочник в разумных пределах", () => {
    expect(COMPLIANCE_REFERENCE.length).toBeLessThan(9000);
  });
});

describe("compliance_reference tool", () => {
  it("зарегистрирован без обязательных параметров, требует доступ marktzugang (своё право с 207)", () => {
    const tool = TOOLS.find((t) => t.name === "compliance_reference");
    expect(tool).toBeDefined();
    expect(tool?.module).toBe("marktzugang");
    expect(tool?.mode).toBe("read");
    expect(tool?.input_schema.required ?? []).toEqual([]);
  });
});
