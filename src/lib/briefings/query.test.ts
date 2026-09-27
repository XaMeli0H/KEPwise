// Юнит-тест carried finding задачи 2 → 3: слой данных обязан передать обе
// статусные колонки НЕТРОНУТЫМИ в CoverageCandidate — фильтр «что считается
// охватом» это дело rules.ts (isCountedCoverage), не query.ts. Без базы.
import { describe, expect, it } from "vitest";
import { toCoverageCandidate } from "./query";

describe("toCoverageCandidate", () => {
  it("переносит participant_status и briefing_status как есть, не решая за вызывающего", () => {
    const row = {
      employee_id: "e1",
      status: "pending" as const,
      cycle_months: 12 as const,
      staff_briefings: { category: "arbeitsschutz" as const, briefing_date: "2026-01-01", status: "draft" as const },
    };
    expect(toCoverageCandidate(row)).toEqual({
      employee_id: "e1",
      category: "arbeitsschutz",
      briefing_date: "2026-01-01",
      cycle_months: 12,
      participant_status: "pending",
      briefing_status: "draft",
      variant: "",
    });
  });

  it("не выдаёт signed/closed за что-то другое: значения проходят один в один", () => {
    const row = {
      employee_id: "e2",
      status: "signed" as const,
      cycle_months: 6 as const,
      staff_briefings: { category: "gefahrstoffe" as const, briefing_date: "2026-05-01", status: "closed" as const },
    };
    const out = toCoverageCandidate(row);
    expect(out.participant_status).toBe("signed");
    expect(out.briefing_status).toBe("closed");
  });

  it("voided-участник аннулированного инструктажа тоже проходит нетронутым (фильтр — не здесь)", () => {
    const row = {
      employee_id: "e3",
      status: "voided" as const,
      cycle_months: 12 as const,
      staff_briefings: { category: "datenschutz" as const, briefing_date: "2025-01-01", status: "annulled" as const },
    };
    expect(toCoverageCandidate(row)).toMatchObject({ participant_status: "voided", briefing_status: "annulled" });
  });

  it("родитель в форме массива (embedding иногда так отдаёт) разбирается так же", () => {
    const row = {
      employee_id: "e4",
      status: "paper" as const,
      cycle_months: 12 as const,
      staff_briefings: [{ category: "brandschutz" as const, briefing_date: "2026-03-01", status: "closed" as const }],
    };
    expect(toCoverageCandidate(row)).toEqual({
      employee_id: "e4",
      category: "brandschutz",
      briefing_date: "2026-03-01",
      cycle_months: 12,
      participant_status: "paper",
      briefing_status: "closed",
      variant: "",
    });
  });

  it("бланк Gesamtunterweisung: вариант ведомости, а у старой без него — по должности участника тогда", () => {
    const base = {
      employee_id: "e5",
      status: "signed" as const,
      cycle_months: 12 as const,
    };
    // Вариант записан в ведомости (200) — он и есть бланк.
    expect(
      toCoverageCandidate({
        ...base,
        job_role: "office",
        staff_briefings: {
          category: "gesamtunterweisung",
          briefing_date: "2026-03-01",
          status: "closed",
          variant: "driver",
        },
      }).variant,
    ).toBe("driver");
    // Старая ведомость без варианта: учили по бланку должности, которая была у
    // человека в тот день (строка участника хранит её).
    expect(
      toCoverageCandidate({
        ...base,
        job_role: "office",
        staff_briefings: { category: "gesamtunterweisung", briefing_date: "2026-03-01", status: "closed", variant: "" },
      }).variant,
    ).toBe("office");
    // У темы без вариантов бланк один — вариант не выдумываем.
    expect(
      toCoverageCandidate({
        ...base,
        job_role: "driver",
        staff_briefings: { category: "datenschutz", briefing_date: "2026-03-01", status: "closed", variant: "" },
      }).variant,
    ).toBe("");
  });
});
