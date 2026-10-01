import { describe, it, expect } from "vitest";
import {
  anchorForShown,
  startYearOf,
  vacationYearBalance,
  type VacationLedgerInput,
  type VacationYearRow,
} from "./vacation-ledger";
import { usedSince } from "./vacation";

const v = (starts_on: string, ends_on: string) => ({
  leave_type: "vacation" as const,
  status: "approved" as const,
  starts_on,
  ends_on,
});

const row = (year: number, patch: Partial<VacationYearRow> = {}): VacationYearRow => ({
  year,
  entitlement_days: null,
  adjustment: 0,
  balance_days: null,
  balance_as_of: null,
  carryover_override: null,
  ...patch,
});

const opts = (employedSince: string | null) => ({
  employedSince,
  week: "mon_fri" as const,
  prorated: true,
});

function input(p: Partial<VacationLedgerInput> & { employedSince?: string | null }): VacationLedgerInput {
  const employedSince = p.employedSince === undefined ? "2018-01-01" : p.employedSince;
  return {
    entitlement: 26,
    leaves: [],
    rows: [],
    startYear: 2026,
    baseYear: employedSince ? Number(employedSince.slice(0, 4)) : null,
    opts: opts(employedSince),
    ...p,
  };
}

describe("usedSince", () => {
  it("считает только дни года начиная с даты", () => {
    const leaves = [v("2026-07-13", "2026-07-17")]; // пн–пт
    expect(usedSince(leaves, 2026, "2026-07-15")).toBe(3);
    expect(usedSince(leaves, 2026, "2026-07-01")).toBe(5);
    expect(usedSince(leaves, 2026, "2026-07-18")).toBe(0);
    expect(usedSince(leaves, 2027, "2026-07-01")).toBe(0);
  });
});

describe("vacationYearBalance", () => {
  it("A: legacy-поправка 2026 переходит переносом в 2027", () => {
    const A = input({
      rows: [row(2026, { adjustment: 4 })],
      leaves: [v("2026-03-02", "2026-03-13"), v("2027-03-01", "2027-03-05")],
    });
    expect(vacationYearBalance(A, 2026)).toMatchObject({
      mode: "legacy",
      remaining: 20,
      carry: 0,
      carryIsManual: false,
      carryUnknown: false,
      anchor: null,
    });
    expect(vacationYearBalance(A, 2027)).toMatchObject({
      mode: "computed",
      carry: 20,
      carryUnknown: false,
      entitlement: 26,
      used: 5,
      usedFromCarry: 5,
      carryLeft: 15,
      remaining: 41,
    });
  });

  it("B: импорт без остатка — перенос неизвестен", () => {
    const B = input({});
    expect(vacationYearBalance(B, 2027)).toMatchObject({ carry: 0, carryUnknown: true });
    // перенос в год заведения не помечается неизвестным
    expect(vacationYearBalance(B, 2026)).toMatchObject({ carry: 0, carryUnknown: false, remaining: 26 });
  });

  it("C: принят в год заведения — год известен, перенос считается", () => {
    const C = input({ employedSince: "2026-03-01", leaves: [v("2026-05-04", "2026-05-05")] });
    expect(vacationYearBalance(C, 2026)).toMatchObject({ entitlement: 22, used: 2, remaining: 20 });
    expect(vacationYearBalance(C, 2027)).toMatchObject({ carry: 20, carryUnknown: false, remaining: 46 });
  });

  it("D: якорь «осталось на дату»", () => {
    const aug = v("2026-08-03", "2026-08-07");
    const o = opts("2018-01-01");
    const a = anchorForShown(12, [aug], "2026-07-14", o);
    expect(a).toEqual({ balance_days: 17, balance_as_of: "2026-07-14" });

    const rows = [row(2026, { ...a, carryover_override: 5 })];
    const base = input({ rows, leaves: [aug] });
    expect(vacationYearBalance(base, 2026)).toMatchObject({
      mode: "anchor",
      remaining: 12,
      carry: 0,
      carryIsManual: false,
      carryUnknown: false,
      anchor: { date: "2026-07-14", days: 17 },
    });
    // отпуск до даты якоря уже учтён в N
    const withFeb = input({ rows, leaves: [aug, v("2026-02-02", "2026-02-06")] });
    expect(vacationYearBalance(withFeb, 2026)?.remaining).toBe(12);
    // убрали августовский — остаток вырос
    const noAug = input({ rows, leaves: [] });
    expect(vacationYearBalance(noAug, 2026)?.remaining).toBe(17);
    // год с якорем известен — следующий год получает перенос
    expect(vacationYearBalance(base, 2027)).toMatchObject({ carry: 12, carryUnknown: false, remaining: 38 });
  });

  it("E: ручной перенос перебивает расчёт", () => {
    const E = input({ rows: [row(2027, { carryover_override: 0 })] });
    expect(vacationYearBalance(E, 2027)).toMatchObject({
      carry: 0,
      carryIsManual: true,
      carryUnknown: false,
      remaining: 26,
    });
    const E2 = input({ rows: [row(2027, { carryover_override: 3.5 })] });
    expect(vacationYearBalance(E2, 2027)).toMatchObject({ carry: 3.5, carryIsManual: true, remaining: 29.5 });
  });

  it("F: перерасход не становится долгом", () => {
    // 29 рабочих дней отпуска при праве 26
    const F = input({
      employedSince: "2026-01-01",
      leaves: [v("2026-03-02", "2026-04-09")], // 6 недель минус 1 день = 29 будней
    });
    expect(vacationYearBalance(F, 2026)?.remaining).toBe(-3);
    expect(vacationYearBalance(F, 2027)).toMatchObject({ carry: 0, carryUnknown: false, remaining: 26 });
  });

  it("G: снимок права года", () => {
    const G = input({ employedSince: "2026-01-01", entitlement: 28, rows: [row(2026, { entitlement_days: 26 })] });
    expect(vacationYearBalance(G, 2026)).toMatchObject({ entitlement: 26, remaining: 26 });
    expect(vacationYearBalance(G, 2027)).toMatchObject({ entitlement: 28, carry: 26, remaining: 54 });
  });

  it("H: цепочка трёх лет", () => {
    const H = input({ employedSince: "2026-01-01" });
    expect(vacationYearBalance(H, 2028)?.remaining).toBe(78);
  });

  it("I: отпуск через Новый год делится по годам", () => {
    const I = input({ employedSince: "2026-01-01", leaves: [v("2026-12-29", "2027-01-04")] });
    expect(vacationYearBalance(I, 2026)?.used).toBe(3);
    expect(vacationYearBalance(I, 2027)?.used).toBe(2);
  });

  it("J: нет права и нет якоря — null", () => {
    expect(vacationYearBalance(input({ entitlement: null }), 2026)).toBeNull();
  });

  it("стажёр без контракта: база в будущем — перенос известен", () => {
    const intern = input({
      employedSince: null,
      baseYear: "pending",
      opts: { employedSince: null, contractSince: null, week: "mon_fri", prorated: true },
    });
    expect(vacationYearBalance(intern, 2026)).toMatchObject({ entitlement: 0, remaining: 0 });
    expect(vacationYearBalance(intern, 2027)).toMatchObject({ carry: 0, carryUnknown: false, entitlement: 0 });
  });

  it("дат нет вовсе (baseYear null) — перенос неизвестен", () => {
    expect(vacationYearBalance(input({ baseYear: null }), 2027)).toMatchObject({ carry: 0, carryUnknown: true });
  });

  it("якорь без права — баланс с entitlement null по математике якоря", () => {
    const rows = [row(2026, { balance_days: 10, balance_as_of: "2026-07-14" })];
    const b = vacationYearBalance(
      input({ entitlement: null, rows, leaves: [v("2026-02-02", "2026-02-06"), v("2026-08-03", "2026-08-04")] }),
      2026,
    );
    expect(b).toMatchObject({ mode: "anchor", entitlement: null, remaining: 8, anchor: { date: "2026-07-14", days: 10 } });
  });

  it("уволен в 2026 — в 2027 право 0, остаток = перенос", () => {
    const U = input({
      rows: [row(2026, { adjustment: 4 })],
      opts: { employedSince: "2018-01-01", employedUntil: "2026-09-30", week: "mon_fri", prorated: true },
    });
    expect(vacationYearBalance(U, 2026)).toMatchObject({ mode: "legacy", entitlement: 26, remaining: 30 });
    expect(vacationYearBalance(U, 2027)).toMatchObject({
      mode: "computed",
      entitlement: 0,
      carry: 30,
      carryUnknown: false,
      remaining: 30,
    });
  });

  it("год до заведения — без переноса и без пометки", () => {
    expect(vacationYearBalance(input({}), 2025)).toMatchObject({ carry: 0, carryUnknown: false });
  });
});

describe("startYearOf", () => {
  it("берёт год в часовом поясе организации", () => {
    expect(startYearOf("2026-12-31T23:30:00Z", "Europe/Berlin")).toBe(2027);
    expect(startYearOf("2026-12-31T22:30:00Z", "Europe/Berlin")).toBe(2026);
  });
});
