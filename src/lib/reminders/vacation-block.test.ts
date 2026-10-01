import { describe, it, expect } from "vitest";
import { vacationBalanceReminders, vacationMissingPeople, vacationReminderYear } from "./vacation-block";
import type { VacationLedgerInput } from "@/lib/scheduling/vacation-ledger";
import { LOCALES, messages } from "@/lib/i18n/messages";
import { reminderDetail } from "./detail";

const people = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Person ${String.fromCharCode(65 + i)}` }));

describe("vacationBalanceReminders — невписанный остаток отпуска", () => {
  it("30 ноября — ещё рано", () => {
    expect(vacationBalanceReminders({ today: "2026-11-30", missing: people(3) })).toEqual([]);
  });

  it("1 декабря — одна строка на всех, а не на человека", () => {
    const out = vacationBalanceReminders({ today: "2026-12-01", missing: people(3) });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: "vacation-balance-missing",
      category: "vacation",
      titleKey: "remVacationBalanceMissing",
      titleParams: { count: 3 },
      href: "/employees",
      severity: "yellow",
      actionRequired: true,
    });
  });

  it("в декабре подпись зовёт вписать остаток на сегодня — перенос в следующий год посчитается", () => {
    // Поля «Resturlaub aus 2026» в декабре 2026 в карточке нет (там — «aus 2025»),
    // поэтому год в подписи — следующий, куда пойдёт перенос.
    expect(vacationBalanceReminders({ today: "2026-12-01", missing: people(3) })[0]).toMatchObject({
      detailKey: "remVacationBalanceMissingDetail",
      detailParams: { hint: { key: "remVacationBalanceMissingHintDec", params: { year: "2027" } } },
    });
  });

  it("с января по март — «Resturlaub aus <прошлый год>», как в форме карточки", () => {
    expect(vacationBalanceReminders({ today: "2027-01-02", missing: people(1) })[0]).toMatchObject({
      detailKey: "remVacationBalanceMissingDetail",
      detailParams: { hint: { key: "remVacationBalanceMissingHintSpring", params: { year: "2026" } } },
    });
  });

  it("31 марта следующего года — ещё напоминаем", () => {
    expect(vacationBalanceReminders({ today: "2027-03-31", missing: people(1) })).toHaveLength(1);
  });

  it("1 апреля — окно закрыто", () => {
    expect(vacationBalanceReminders({ today: "2027-04-01", missing: people(1) })).toEqual([]);
  });

  it("никого без остатка — строки нет", () => {
    expect(vacationBalanceReminders({ today: "2026-12-15", missing: people(0) })).toEqual([]);
  });
});

describe("vacationBalanceReminders — кого именно вписать", () => {
  it("один человек — имя в подписи и ссылка прямо на его карточку", () => {
    const [r] = vacationBalanceReminders({ today: "2026-12-01", missing: [{ id: "e7", name: "Olena Kravets" }] });
    expect(r.href).toBe("/employees/e7");
    expect(reminderDetail(r, "de")).toBe(
      "Olena Kravets · Trag in der Mitarbeiterkarte „Urlaub übrig heute (gesamt)“ ein — daraus wird der Resturlaub für 2027 berechnet",
    );
  });

  it("несколько — все имена по алфавиту, ссылка на список сотрудников", () => {
    const [r] = vacationBalanceReminders({
      today: "2027-01-10",
      missing: [{ id: "b", name: "Zora" }, { id: "a", name: "Anna" }, { id: "c", name: "Ömer" }],
    });
    expect(r.href).toBe("/employees");
    expect(reminderDetail(r, "ru")).toMatch(/^Anna, Ömer, Zora · /);
  });

  it("больше восьми — восемь имён и «и ещё N» на языке зрителя", () => {
    const [r] = vacationBalanceReminders({ today: "2026-12-01", missing: people(11) });
    expect(r.titleParams).toEqual({ count: 11 });
    const de = reminderDetail(r, "de");
    expect(de).toMatch(/^Person A, Person B, Person C, Person D, Person E, Person F, Person G, Person H und 3 weitere · /);
    expect(de).not.toContain("Person I");
    expect(reminderDetail(r, "ru")).toContain("и ещё 3");
  });

  it.each(LOCALES)("%s: подпись собирается без сырых {плейсхолдеров}", (locale) => {
    const [r] = vacationBalanceReminders({ today: "2026-12-01", missing: people(10) });
    expect(reminderDetail(r, locale)).not.toMatch(/[{}]/);
  });
});

describe("vacationReminderYear — за какой год спрашиваем перенос", () => {
  it("в декабре — следующий год (перенос в него ещё впереди)", () => {
    expect(vacationReminderYear("2026-12-01")).toBe(2027);
  });
  it("в январе–марте — текущий", () => {
    expect(vacationReminderYear("2027-01-02")).toBe(2027);
    expect(vacationReminderYear("2027-03-31")).toBe(2027);
  });
  it("вне окна — null", () => {
    expect(vacationReminderYear("2026-11-30")).toBeNull();
    expect(vacationReminderYear("2027-04-01")).toBeNull();
  });
});

describe("заголовок напоминания — число отдельно от слова", () => {
  // «у 1 сотрудников», «for 1 employees»: множественное число со счётчиком
  // ломается на единице. Формат «метка: {count}» верен при любом числе.
  it.each(LOCALES)("%s: «…: {count}» в конце, без согласования числа", (locale) => {
    expect(messages[locale].remVacationBalanceMissing).toMatch(/: \{count\}$/);
  });
});

describe("vacationMissingPeople — кого звать (/qa 01.10, пункт A)", () => {
  // Человек, заведённый импортом в 2026, работает с 2018; Stand bei Übernahme не вписан.
  const imported = (p: Partial<VacationLedgerInput> = {}): VacationLedgerInput => ({
    entitlement: 26,
    leaves: [],
    rows: [],
    startYear: 2026,
    baseYear: 2018,
    opts: { week: "mon_fri", employedSince: "2018-01-01", prorated: true },
    ...p,
  });
  const names = new Map([["a", "Anna"], ["b", "Bogdan"]]);

  it("январь–март года заведения: импортированный без «Stand bei Übernahme» — в списке", () => {
    expect(vacationMissingPeople(new Map([["a", imported()]]), names, 2026)).toEqual([{ id: "a", name: "Anna" }]);
  });

  it("вписан якорь или ручной перенос года — не в списке", () => {
    const anchored = imported({
      rows: [{ year: 2026, entitlement_days: null, adjustment: 0, balance_days: 5, balance_as_of: "2026-02-01", carryover_override: null }],
    });
    expect(vacationMissingPeople(new Map([["a", anchored]]), names, 2026)).toEqual([]);
  });

  it("декабрь (год — следующий): тот же человек ровно один раз — через неизвестный перенос", () => {
    const out = vacationMissingPeople(new Map([["a", imported()], ["b", imported({ baseYear: 2026, opts: { week: "mon_fri", employedSince: "2026-03-01", prorated: true } })]]), names, 2027);
    expect(out).toEqual([{ id: "a", name: "Anna" }]);
  });

  it("строка напоминания называет его по имени", () => {
    const missing = vacationMissingPeople(new Map([["a", imported()]]), names, 2026);
    const [r] = vacationBalanceReminders({ today: "2026-02-10", missing });
    expect(r.href).toBe("/employees/a");
    expect(reminderDetail(r, "de")).toMatch(/^Anna · /);
  });
});
