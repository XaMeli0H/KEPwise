// Каким находкам аудита топлива решение без объяснения не засчитывается (решение владельца
// 13.11.2026). Один список на экран и на сервер: разойдись они — кнопка обещала бы «одним
// нажатием», а действие отказывало бы.
import { describe, expect, it } from "vitest";
import { NOTE_REQUIRED_RULES, noteRequirement } from "./note-required";

describe("объяснение у решения находки", () => {
  it("критичная — всегда, каким бы ни было правило", () => {
    for (const rule of ["A2", "A7", "A8", "A9", "P", "A4", "Z99"]) {
      expect(noteRequirement({ severity: "hard", rule }), rule).toBe("hard");
    }
  });

  it("заметная — только «две подряд», «нерабочий день», «праздник» и перепробег", () => {
    for (const rule of ["A1", "A4", "A5", "K"]) {
      expect(noteRequirement({ severity: "soft", rule }), rule).toBe("rule");
    }
    expect([...NOTE_REQUIRED_RULES].sort()).toEqual(["A1", "A4", "A5", "K"]);
  });

  it("остальные заметные — одним нажатием: мелкий долив, вне окна, перерасход, группа", () => {
    for (const rule of ["A3", "A6", "N", "A11"]) {
      expect(noteRequirement({ severity: "soft", rule }), rule).toBeNull();
    }
  });

  it("подсказка объяснения не требует", () => {
    expect(noteRequirement({ severity: "info", rule: "A10" })).toBeNull();
    expect(noteRequirement({ severity: "info", rule: "A2" })).toBeNull();
  });
});
