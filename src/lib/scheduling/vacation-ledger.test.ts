import { describe, it, expect } from "vitest";
import {
  anchorForShown,
  balanceEditable,
  baseYearOf,
  factYearOf,
  needsBalanceEntry,
  ledgerInputFor,
  startYearOf,
  yearMode,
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

  it("E3: override(2027) → 2028 carry computed (not unknown)", () => {
    // Импорт 2026 без остатка: 2026 и 2027 неизвестны, но кадровик вписал перенос
    // в 2027 — дальше цепочка идёт сама, и в декабре 2027 напоминание молчит.
    const E3 = input({
      rows: [row(2027, { carryover_override: 4 })],
      leaves: [v("2027-03-01", "2027-03-05")],
    });
    expect(vacationYearBalance(E3, 2027)).toMatchObject({ carry: 4, carryIsManual: true, remaining: 25 });
    expect(vacationYearBalance(E3, 2028)).toMatchObject({ carry: 25, carryIsManual: false, carryUnknown: false, remaining: 51 });
    // Перенос в 2026 (год заведения) вручную тоже делает год известным.
    const E4 = input({ rows: [row(2026, { carryover_override: 2 })] });
    expect(vacationYearBalance(E4, 2027)).toMatchObject({ carry: 28, carryUnknown: false });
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

  it("уволен в 2026 — 2026 считается, 2027 баланса нет (не перенос «навечно», /qa 01.10)", () => {
    const U = input({
      rows: [row(2026, { adjustment: 4 })],
      opts: { employedSince: "2018-01-01", employedUntil: "2026-09-30", week: "mon_fri", prorated: true },
    });
    expect(vacationYearBalance(U, 2026)).toMatchObject({ mode: "legacy", entitlement: 26, remaining: 30 });
    expect(vacationYearBalance(U, 2027)).toBeNull();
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

describe("baseYearOf — три ответа vacationBase не путаем", () => {
  it("контракт есть — год контракта", () => {
    expect(baseYearOf({ employed_since: "2027-03-01", internship_started_on: null })).toBe(2027);
    expect(baseYearOf({ employed_since: "2027-03-01", internship_started_on: "2026-11-01" })).toBe(2027);
  });
  it("практика без контракта — pending, а не null", () => {
    expect(baseYearOf({ employed_since: null, internship_started_on: "2026-11-01" })).toBe("pending");
  });
  it("дат нет вовсе — null (правило 2 не действует)", () => {
    expect(baseYearOf({ employed_since: null, internship_started_on: null })).toBeNull();
  });
});

describe("ledgerInputFor — сотрудник из базы в вход гроссбуха", () => {
  const ctx = { timezone: "Europe/Berlin", week: "mon_fri" as const, holidays: new Set<string>() };
  const emp = {
    created_at: "2026-12-31T23:30:00Z",
    vacation_days_per_year: 26,
    vacation_prorated: true,
    employed_since: "2020-01-01",
    internship_started_on: null,
    employed_until: null,
  };
  it("startYear — год заведения по поясу фирмы (01.01 00:30 Берлин — уже 2027)", () => {
    expect(ledgerInputFor(emp, [], [], ctx).startYear).toBe(2027);
  });
  it("опции расчёта — как в карточке (contractSince = vacationBase)", () => {
    const l = ledgerInputFor({ ...emp, employed_since: null, internship_started_on: "2026-05-01" }, [], [], ctx);
    expect(l.baseYear).toBe("pending");
    expect(l.opts.contractSince).toBeNull();
    expect(l.entitlement).toBe(26);
    expect(l.opts.prorated).toBe(true);
    const none = ledgerInputFor({ ...emp, employed_since: null }, [], [], ctx);
    expect(none.baseYear).toBeNull();
    expect(none.opts.contractSince).toBeUndefined();
  });
});

describe("yearMode — режим года по строке", () => {
  it("якорь, legacy, расчёт", () => {
    expect(yearMode([row(2026, { balance_days: 5, balance_as_of: "2026-07-01" })], 2026)).toBe("anchor");
    expect(yearMode([row(2026, { adjustment: 3 })], 2026)).toBe("legacy");
    expect(yearMode([row(2026, { carryover_override: 4 })], 2026)).toBe("computed");
    expect(yearMode([], 2026)).toBe("computed");
  });
});

describe("balanceEditable", () => {
  it("договор в этом году или раньше — остаток вписывают", () => {
    expect(balanceEditable(2026, 2026)).toBe(true);
    expect(balanceEditable(2018, 2026)).toBe(true);
  });
  it("дат нет вовсе — вписывают (как раньше)", () => {
    expect(balanceEditable(null, 2026)).toBe(true);
  });
  it("договор с будущего года или стажёр без договора — вписывать нечего", () => {
    expect(balanceEditable(2027, 2026)).toBe(false);
    expect(balanceEditable("pending", 2026)).toBe(false);
  });
});

describe("ушедший сотрудник (/qa 01.10: перенос тёк после ухода вечно)", () => {
  const leaver = (until: string, p: Partial<VacationLedgerInput> = {}) =>
    input({ startYear: 2025, opts: { ...opts("2018-01-01"), employedUntil: until }, ...p });

  it("после года ухода баланса нет — ни права, ни выдуманного переноса", () => {
    const i = leaver("2026-10-31", { rows: [row(2025, { balance_days: 10, balance_as_of: "2025-12-31" })] });
    expect(vacationYearBalance(i, 2026)).not.toBeNull();
    expect(vacationYearBalance(i, 2027)).toBeNull();
    expect(vacationYearBalance(i, 2030)).toBeNull();
  });

  it("год ухода считается как раньше: перенос из прошлого года + право до ухода", () => {
    const i = leaver("2026-10-31", { rows: [row(2025, { balance_days: 10, balance_as_of: "2025-12-31" })] });
    const b = vacationYearBalance(i, 2026)!;
    expect(b.carry).toBe(10);
    expect(b.remaining).toBe(b.carry + b.entitlement! - b.used);
  });

  it("factYearOf: работающий — текущий год; ушедший — год ухода и дата", () => {
    expect(factYearOf(input({}), "2027-02-10")).toEqual({ year: 2027, exit: null });
    expect(factYearOf(leaver("2026-10-31"), "2027-02-10")).toEqual({ year: 2026, exit: "2026-10-31" });
    // Ушёл в этом году — год тот же, но число — «при уходе».
    expect(factYearOf(leaver("2026-03-31"), "2026-10-01")).toEqual({ year: 2026, exit: "2026-03-31" });
    // Уходит позже — ещё работает.
    expect(factYearOf(leaver("2026-12-31"), "2026-10-01")).toEqual({ year: 2026, exit: null });
    expect(factYearOf(leaver("2026-10-01"), "2026-10-01")).toEqual({ year: 2026, exit: null });
  });
});

describe("needsBalanceEntry — Stand bei Übernahme не вписан (/qa 01.10, пункт A)", () => {
  // Импорт 2026 завёл человека, работающего с 2018: перенос в год заведения по
  // правилу гроссбуха 0 и не «unbekannt» — признак отдельный.
  it("заведён в этом году, работает раньше, строки года нет — да", () => {
    expect(needsBalanceEntry(input({}), 2026)).toBe(true);
    // Правило гроссбуха не меняется: перенос в год заведения — 0, не unbekannt.
    const b = vacationYearBalance(input({}), 2026)!;
    expect(b.carry).toBe(0);
    expect(b.carryUnknown).toBe(false);
  });

  it("якорь, legacy-поправка или ручной перенос года — уже вписано", () => {
    expect(needsBalanceEntry(input({ rows: [row(2026, { balance_days: 5, balance_as_of: "2026-03-01" })] }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({ rows: [row(2026, { adjustment: 3 })] }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({ rows: [row(2026, { carryover_override: 0 })] }), 2026)).toBe(false);
  });

  it("договор в год заведения или позже, стажёр, без дат, без нормы — нет", () => {
    expect(needsBalanceEntry(input({ employedSince: "2026-04-01" }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({ baseYear: "pending" }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({ baseYear: null }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({ entitlement: null }), 2026)).toBe(false);
  });

  it("ушёл до года — нет (просить вписать остаток ушедшему незачем); уходит в этом году — да", () => {
    const withUntil = (until: string) => input({ opts: { ...opts("2018-01-01"), employedUntil: until } });
    expect(needsBalanceEntry(withUntil("2025-12-31"), 2026)).toBe(false);
    expect(needsBalanceEntry(withUntil("2026-12-31"), 2026)).toBe(true);
  });

  it("не год заведения — нет: дальше цепочка (или carryUnknown) отвечает сама", () => {
    expect(needsBalanceEntry(input({ startYear: 2025 }), 2026)).toBe(false);
    expect(needsBalanceEntry(input({}), 2027)).toBe(false);
  });
});
