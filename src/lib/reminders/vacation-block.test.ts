import { describe, it, expect } from "vitest";
import { vacationBalanceReminders, vacationReminderYear } from "./vacation-block";
import { LOCALES, messages } from "@/lib/i18n/messages";

describe("vacationBalanceReminders — невписанный остаток отпуска", () => {
  it("30 ноября — ещё рано", () => {
    expect(vacationBalanceReminders({ today: "2026-11-30", missing: 3 })).toEqual([]);
  });

  it("1 декабря — одна строка на всех, а не на человека", () => {
    const out = vacationBalanceReminders({ today: "2026-12-01", missing: 3 });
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
    expect(vacationBalanceReminders({ today: "2026-12-01", missing: 3 })[0]).toMatchObject({
      detailKey: "remVacationBalanceMissingHintDec",
      detailParams: { year: "2027" },
    });
  });

  it("с января по март — «Resturlaub aus <прошлый год>», как в форме карточки", () => {
    expect(vacationBalanceReminders({ today: "2027-01-02", missing: 1 })[0]).toMatchObject({
      detailKey: "remVacationBalanceMissingHintSpring",
      detailParams: { year: "2026" },
    });
  });

  it("31 марта следующего года — ещё напоминаем", () => {
    expect(vacationBalanceReminders({ today: "2027-03-31", missing: 1 })).toHaveLength(1);
  });

  it("1 апреля — окно закрыто", () => {
    expect(vacationBalanceReminders({ today: "2027-04-01", missing: 1 })).toEqual([]);
  });

  it("никого без остатка — строки нет", () => {
    expect(vacationBalanceReminders({ today: "2026-12-15", missing: 0 })).toEqual([]);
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
