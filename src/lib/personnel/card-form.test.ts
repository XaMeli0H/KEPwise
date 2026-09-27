// Сторож формы карточки сотрудника (ночной аудит 27.09).
//
// S1-H1: любое сохранение карточки (телефон, адрес) с пустым полем «Остаток»
//        записывало поправку 0 и год null — перенесённый остаток отпуска молча
//        обнулялся. Регрессия f389f76e (12.09), на проде две недели.
// S1-M2: дробный остаток (8,33 при пропорции) — поле `type="number"` присылает
//        «8.333», а parseNumber читает точку перед тремя цифрами как тысячи.
import { describe, expect, it } from "vitest";
import { parseFormNumber, roundDays, vacationAdjustmentPatch } from "./card-form";
import { remainingVacation } from "@/lib/scheduling/vacation";

const base = {
  entitlement: 24,
  leaves: [],
  year: 2026,
  opts: { week: "mon_fri" as const, employedSince: "2020-01-01", contractSince: "2020-01-01", prorated: true },
};

describe("vacationAdjustmentPatch — поправку трогаем, только если остаток меняли (S1-H1)", () => {
  it("пустое поле — колонок поправки в патче нет вовсе", () => {
    expect(vacationAdjustmentPatch({ ...base, balanceRaw: "", shownRaw: "30" })).toEqual({});
  });

  it("то же число, что показывали, — поправка не пересчитывается", () => {
    expect(vacationAdjustmentPatch({ ...base, balanceRaw: "30", shownRaw: "30" })).toEqual({});
    expect(vacationAdjustmentPatch({ ...base, balanceRaw: "8.33", shownRaw: "8.33" })).toEqual({});
  });

  it("изменили — поправка от расчёта и год", () => {
    expect(vacationAdjustmentPatch({ ...base, balanceRaw: "30", shownRaw: "24" })).toEqual({
      vacation_days_adjustment: 6,
      vacation_adjustment_year: 2026,
    });
  });

  it("вернули к расчёту — поправка 0 и год снимается", () => {
    expect(vacationAdjustmentPatch({ ...base, balanceRaw: "24", shownRaw: "30" })).toEqual({
      vacation_days_adjustment: 0,
      vacation_adjustment_year: null,
    });
  });

  it("сохранение с тем же остатком не меняет то, что видит человек", () => {
    // Было: поправка +6 на 2026 → остаток 30. Сохранили карточку, остаток не трогали.
    const shown = remainingVacation(24, [], 2026, { ...base.opts, adjustment: 6, adjustmentYear: 2026 });
    const patch = vacationAdjustmentPatch({ ...base, balanceRaw: String(shown), shownRaw: String(shown) });
    const after = remainingVacation(24, [], 2026, {
      ...base.opts,
      adjustment: patch.vacation_days_adjustment ?? 6,
      adjustmentYear: patch.vacation_adjustment_year === undefined ? 2026 : patch.vacation_adjustment_year,
    });
    expect(after).toBe(30);
  });
});

describe("parseFormNumber / roundDays (S1-M2)", () => {
  it("канон поля type=number читается как число, а не как тысячи", () => {
    expect(parseFormNumber("8.333")).toBeCloseTo(8.333);
    expect(parseFormNumber("10.42")).toBeCloseTo(10.42);
    expect(parseFormNumber("-2")).toBe(-2);
  });

  it("запятая и пустота — как в импорте", () => {
    expect(parseFormNumber("8,5")).toBe(8.5);
    expect(parseFormNumber("")).toBeNull();
    expect(parseFormNumber("abc")).toBeNull();
  });

  it("остаток — не больше двух знаков", () => {
    expect(roundDays(12.170000000000002)).toBe(12.17);
    expect(roundDays(8.3333)).toBe(8.33);
  });
});
