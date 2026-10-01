// Сторож формы карточки сотрудника (ночной аудит 27.09).
//
// S1-H1: любое сохранение карточки (телефон, адрес) с пустым полем «Остаток»
//        записывало поправку 0 и год null — перенесённый остаток отпуска молча
//        обнулялся. Регрессия f389f76e (12.09), на проде две недели.
// S1-M2: дробный остаток (8,33 при пропорции) — поле `type="number"` присылает
//        «8.333», а parseNumber читает точку перед тремя цифрами как тысячи.
import { describe, expect, it } from "vitest";
import { parseFormNumber, roundDays, vacationYearPatch } from "./card-form";
import type { VacationLedgerInput, VacationYearRow } from "@/lib/scheduling/vacation-ledger";

const ledger = (p: Partial<VacationLedgerInput> = {}): VacationLedgerInput => ({
  entitlement: 24,
  leaves: [],
  rows: [],
  startYear: 2026,
  baseYear: 2020,
  opts: { week: "mon_fri", employedSince: "2020-01-01", contractSince: "2020-01-01", prorated: true },
  ...p,
});
const row = (patch: Partial<VacationYearRow>): VacationYearRow => ({
  year: 2026,
  entitlement_days: null,
  adjustment: 0,
  balance_days: null,
  balance_as_of: null,
  carryover_override: null,
  ...patch,
});
const args = (p: Partial<Parameters<typeof vacationYearPatch>[0]> = {}) => ({
  balanceRaw: "20",
  balanceShownRaw: "20",
  carryRaw: "20",
  carryShownRaw: "20",
  carryReset: false,
  ledger: ledger(),
  year: 2026,
  today: "2026-10-01",
  ...p,
});

describe("vacationYearPatch — пишем только то, что человек изменил (S1-H1)", () => {
  it("оба поля равны показанным — ничего не пишем", () => {
    expect(vacationYearPatch(args())).toEqual({});
    expect(vacationYearPatch(args({ balanceRaw: "8.33", balanceShownRaw: "8.33" }))).toEqual({});
  });

  it("пустые поля — ничего не пишем (сохранили телефон)", () => {
    expect(vacationYearPatch(args({ balanceRaw: "", carryRaw: "" }))).toEqual({});
  });

  it("остаток 12 при показанных 20 — якорь на сегодня", () => {
    expect(vacationYearPatch(args({ balanceRaw: "12" }))).toEqual({
      anchor: { balance_days: 12, balance_as_of: "2026-10-01" },
    });
  });

  it("якорь — остаток ДО уже заведённых отпусков с сегодняшнего дня", () => {
    const leaves = [{ leave_type: "vacation" as const, starts_on: "2026-10-05", ends_on: "2026-10-09" }];
    expect(vacationYearPatch(args({ balanceRaw: "12", ledger: ledger({ leaves }) })).anchor).toEqual({
      balance_days: 17,
      balance_as_of: "2026-10-01",
    });
  });

  it("перенос 4 при показанных 20 — ручной перенос", () => {
    expect(vacationYearPatch(args({ carryRaw: "4" }))).toEqual({ carryover_override: 4 });
  });

  it("изменены оба — побеждает остаток, перенос не пишется", () => {
    expect(vacationYearPatch(args({ balanceRaw: "12", carryRaw: "4" }))).toEqual({
      anchor: { balance_days: 12, balance_as_of: "2026-10-01" },
    });
  });

  it("«Berechnung übernehmen» — ручной перенос снимается", () => {
    expect(vacationYearPatch(args({ carryReset: true }))).toEqual({ carryover_override: null });
  });

  it("ввод округляется до половины дня", () => {
    expect(vacationYearPatch(args({ carryRaw: "7,3" }))).toEqual({ carryover_override: 7.5 });
    expect(vacationYearPatch(args({ balanceRaw: "7,3" })).anchor?.balance_days).toBe(7.5);
  });

  it("отрицательный перенос — ноль (перерасход долгом не становится)", () => {
    expect(vacationYearPatch(args({ carryRaw: "-3" }))).toEqual({ carryover_override: 0 });
  });

  it("в году с якорем или legacy перенос не пишется вовсе — ни ввод, ни сброс", () => {
    const anchored = ledger({ rows: [row({ balance_days: 10, balance_as_of: "2026-07-14" })] });
    expect(vacationYearPatch(args({ ledger: anchored, carryRaw: "4" }))).toEqual({});
    expect(vacationYearPatch(args({ ledger: anchored, carryReset: true }))).toEqual({});
    const legacy = ledger({ rows: [row({ adjustment: 3 })] });
    expect(vacationYearPatch(args({ ledger: legacy, carryRaw: "4" }))).toEqual({});
    // А новый остаток в legacy-году переводит его в режим якоря.
    expect(vacationYearPatch(args({ ledger: legacy, balanceRaw: "12" })).anchor?.balance_days).toBe(12);
  });

  it("договор с будущего года или стажёр без договора — вписывать нечего", () => {
    expect(vacationYearPatch(args({ ledger: ledger({ baseYear: 2027 }), balanceRaw: "12", carryRaw: "4" }))).toEqual({});
    expect(vacationYearPatch(args({ ledger: ledger({ baseYear: "pending" }), balanceRaw: "12" }))).toEqual({});
    // Дат нет вовсе (импорт) — поля работают.
    expect(vacationYearPatch(args({ ledger: ledger({ baseYear: null }), carryRaw: "4" }))).toEqual({
      carryover_override: 4,
    });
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
