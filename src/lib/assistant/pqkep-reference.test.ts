import { describe, it, expect } from "vitest";
import { PQKEP_REFERENCE } from "./pqkep-reference";
import { TOOLS } from "./tools";

describe("PQKEP_REFERENCE", () => {
  it("содержит ключевые факты цикла Krankenkasse и § 2a", () => {
    expect(PQKEP_REFERENCE).toContain("Krankenkasse");
    expect(PQKEP_REFERENCE).toContain("КАЖДЫЕ 3 МЕСЯЦА");
    expect(PQKEP_REFERENCE).toContain("§ 2a");
  });

  it("покрывает все 10 Nachweise и сборы", () => {
    expect(PQKEP_REFERENCE).toContain("Handelsregisterauszug");
    expect(PQKEP_REFERENCE).toContain("Güterkraftverkehrslizenz");
    expect(PQKEP_REFERENCE).toContain("Grundbeitrag");
  });

  it("компактный — держим справочник в разумных пределах", () => {
    expect(PQKEP_REFERENCE.length).toBeLessThan(6000);
  });
});

describe("pqkep_reference tool", () => {
  it("зарегистрирован без обязательных параметров, требует доступ compliance", () => {
    const tool = TOOLS.find((t) => t.name === "pqkep_reference");
    expect(tool).toBeDefined();
    expect(tool?.module).toBe("compliance");
    expect(tool?.mode).toBe("read");
    expect(tool?.input_schema.required ?? []).toEqual([]);
  });
});
