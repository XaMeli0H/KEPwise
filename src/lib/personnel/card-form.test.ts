// Сторож формы карточки сотрудника (ночной аудит 27.09).
//
// S1-H1: любое сохранение карточки (телефон, адрес) с пустым полем «Остаток»
//        записывало поправку 0 и год null — перенесённый остаток отпуска молча
//        обнулялся. Регрессия f389f76e (12.09), на проде две недели.
// S1-M2: дробный остаток (8,33 при пропорции) — поле `type="number"` присылает
//        «8.333», а parseNumber читает точку перед тремя цифрами как тысячи.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseFormNumber, roundDays, vacationYearPatch, vacationYearStale, vacationYearWritePlan } from "./card-form";
import { todayIn } from "@/lib/i18n/datetime";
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

describe("vacationYearPatch — якорь снимается (/qa 01.10: вписанный остаток нельзя было вернуть к расчёту)", () => {
  const anchored = ledger({ rows: [row({ balance_days: 10, balance_as_of: "2026-07-14" })] });

  it("галочка у года с якорем — anchorReset, и она сильнее числа в поле", () => {
    expect(vacationYearPatch(args({ ledger: anchored, anchorReset: true }))).toEqual({ anchorReset: true });
    expect(vacationYearPatch(args({ ledger: anchored, anchorReset: true, balanceRaw: "3" }))).toEqual({ anchorReset: true });
  });

  it("без якоря галочка ничего не делает (её и не показывают)", () => {
    expect(vacationYearPatch(args({ anchorReset: true }))).toEqual({});
    expect(vacationYearPatch(args({ ledger: ledger({ rows: [row({ adjustment: 3 })] }), anchorReset: true }))).toEqual({});
  });

  it("стажёр без договора — и сброс не пишется", () => {
    expect(vacationYearPatch(args({ ledger: { ...anchored, baseYear: "pending" }, anchorReset: true }))).toEqual({});
  });
});

describe("vacationYearPatch — ушедший (/qa 01.10)", () => {
  it("ушёл в прошлом году — в текущий год ничего не пишем", () => {
    const left = ledger({ opts: { ...ledger().opts, employedUntil: "2025-10-31" } });
    expect(vacationYearPatch(args({ ledger: left, balanceRaw: "12", carryRaw: "4" }))).toEqual({});
  });

  it("ушёл в этом году (дата позади) — тоже ничего: число уже «offen bei Austritt»", () => {
    const left = ledger({ opts: { ...ledger().opts, employedUntil: "2026-09-30" } });
    expect(vacationYearPatch(args({ ledger: left, balanceRaw: "12", carryRaw: "4" }))).toEqual({});
    expect(vacationYearPatch(args({ ledger: { ...left, rows: [row({ balance_days: 3, balance_as_of: "2026-02-01" })] }, anchorReset: true }))).toEqual({});
  });

  it("уходит в этом году — поля работают", () => {
    const leaving = ledger({ opts: { ...ledger().opts, employedUntil: "2026-12-31" } });
    expect(vacationYearPatch(args({ ledger: leaving, carryRaw: "4" }))).toEqual({ carryover_override: 4 });
  });
});

describe("vacationYearStale — сохранили после полуночи 31.12 (/qa 01.10)", () => {
  afterEach(() => vi.useRealTimers());

  it("форма открыта 31.12 в 23:58, сохранена 01.01 в 00:02 — отпуск не пишем", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T22:58:00Z")); // 23:58 в Берлине
    const formYear = todayIn("Europe/Berlin").slice(0, 4);
    vi.setSystemTime(new Date("2026-12-31T23:02:00Z")); // 00:02 1 января в Берлине
    const serverYear = Number(todayIn("Europe/Berlin").slice(0, 4));
    expect(formYear).toBe("2026");
    expect(serverYear).toBe(2027);
    expect(vacationYearStale(formYear, serverYear, { anchor: { balance_days: 4, balance_as_of: "2027-01-01" } })).toBe(true);
    expect(vacationYearStale(formYear, serverYear, { carryover_override: 2 })).toBe(true);
    expect(vacationYearStale(formYear, serverYear, { anchorReset: true })).toBe(true);
  });

  it("отпуск не трогали, год тот же или года в форме нет — сохраняем как обычно", () => {
    expect(vacationYearStale("2026", 2027, {})).toBe(false);
    expect(vacationYearStale("2027", 2027, { carryover_override: 2 })).toBe(false);
    expect(vacationYearStale("", 2027, { carryover_override: 2 })).toBe(false);
  });
});

describe("vacationYearWritePlan — запись и журнал (/qa 01.10)", () => {
  const anchorRow = { balance_days: 10, balance_as_of: "2026-07-14", carryover_override: null };

  it("снятие якоря: update двух колонок, событие vacation_anchor_cleared с прежним значением", () => {
    expect(vacationYearWritePlan({ anchorReset: true }, anchorRow, "8")).toEqual({
      fields: { balance_days: null, balance_as_of: null },
      action: "vacation_anchor_cleared",
      before: { balance_days: 10, balance_as_of: "2026-07-14" },
      after: null,
      anchorClear: true,
    });
  });

  it("снимать нечего (якорь уже снят соседней вкладкой) — ничего не пишем", () => {
    expect(vacationYearWritePlan({ anchorReset: true }, null, "8")).toBeNull();
    expect(vacationYearWritePlan({ anchorReset: true }, { ...anchorRow, balance_days: null, balance_as_of: null }, "8")).toBeNull();
  });

  it("первый якорь года: «до» — посчитанный остаток, который видел кадровик, а не null", () => {
    const plan = vacationYearWritePlan({ anchor: { balance_days: 12, balance_as_of: "2026-10-01" } }, null, "17.33");
    expect(plan).toMatchObject({ action: "vacation_anchor_set", before: { computed_remaining: 17.33 }, anchorClear: false });
  });

  it("повторный якорь: «до» — прежний якорь", () => {
    const plan = vacationYearWritePlan({ anchor: { balance_days: 12, balance_as_of: "2026-10-01" } }, anchorRow, "8");
    expect(plan?.before).toEqual({ balance_days: 10, balance_as_of: "2026-07-14" });
  });

  it("сброс ручного переноса, которого не было, — строку не заводим", () => {
    expect(vacationYearWritePlan({ carryover_override: null }, null, "")).toBeNull();
    expect(vacationYearWritePlan({ carryover_override: 4 }, null, "")).toMatchObject({ action: "vacation_carry_set", before: null, after: 4 });
  });
});
