import { describe, expect, it } from "vitest";
import { invoiceHalfKey, invoicePeriodChoices, invoicePeriodFor, invoicePeriodForRows, nextPeriod, previousPeriod, resolvePeriod, sameLastYear, periodFromSearch, isIsoDate, withinDays, withinInvoiceRollback } from "./period";

describe("withinDays", () => {
  const now = new Date("2026-09-16T10:00:00Z");

  it("выписка вчерашняя — откат ещё есть", () => {
    expect(withinDays("2026-09-15T10:00:00Z", 30, now)).toBe(true);
  });

  it("ровно на границе 30 дней — ещё внутри окна, как у функции 151", () => {
    expect(withinDays("2026-08-17T10:00:00Z", 30, now)).toBe(true);
  });

  it("на минуту старше границы — окно закрыто", () => {
    expect(withinDays("2026-08-17T09:59:00Z", 30, now)).toBe(false);
  });

  it("мусор вместо момента — не открывает окно", () => {
    expect(withinDays("не дата", 30, now)).toBe(false);
  });
});

describe("withinInvoiceRollback", () => {
  it("счёт загружен в этом квартале — откат есть до конца следующего", () => {
    // Загрузка 16.09.2026 (Q3) → крайний день 31.12.2026.
    expect(withinInvoiceRollback("2026-09-16T10:00:00Z", new Date("2026-12-31T23:00:00Z"))).toBe(true);
  });

  it("первый день через-квартала — окно закрыто", () => {
    expect(withinInvoiceRollback("2026-09-16T10:00:00Z", new Date("2027-01-01T00:30:00Z"))).toBe(false);
  });

  it("окно считается от квартала загрузки, а не от 180 дней", () => {
    // Загрузка 01.07 и 30.09 — один квартал, один и тот же крайний день.
    expect(withinInvoiceRollback("2026-07-01T00:00:00Z", new Date("2026-12-31T00:00:00Z"))).toBe(true);
    expect(withinInvoiceRollback("2026-09-30T00:00:00Z", new Date("2026-12-31T00:00:00Z"))).toBe(true);
  });

  it("мусор вместо момента — не открывает окно", () => {
    expect(withinInvoiceRollback("не дата", new Date("2026-09-16T10:00:00Z"))).toBe(false);
  });
});

describe("invoicePeriodChoices", () => {
  it("первая половина месяца: предыдущая — конец прошлого, следующая — вторая половина этого", () => {
    expect(invoicePeriodChoices("2026-09-10")).toEqual({
      previous: { from: "2026-08-16", to: "2026-08-31" },
      current: { from: "2026-09-01", to: "2026-09-15" },
      next: { from: "2026-09-16", to: "2026-09-30" },
    });
  });

  it("вторая половина: предыдущая — первая половина того же месяца", () => {
    expect(invoicePeriodChoices("2026-09-20")).toEqual({
      previous: { from: "2026-09-01", to: "2026-09-15" },
      current: { from: "2026-09-16", to: "2026-09-30" },
      next: { from: "2026-10-01", to: "2026-10-15" },
    });
  });

  it("конец года переводит на январь", () => {
    expect(invoicePeriodChoices("2026-12-31").next).toEqual({ from: "2027-01-01", to: "2027-01-15" });
  });

  it("начало января: предыдущая половина — конец декабря прошлого года", () => {
    // Ради этого случая кнопка и заводилась: счёт за первую половину января
    // приходит, когда декабрьский ещё не закрыт, и рукой вводить обе даты с
    // переходом через год — верный способ ошибиться.
    expect(invoicePeriodChoices("2027-01-05").previous).toEqual({ from: "2026-12-16", to: "2026-12-31" });
  });

  it("февраль високосного года считает свой конец сам", () => {
    expect(invoicePeriodChoices("2028-02-20")).toEqual({
      previous: { from: "2028-02-01", to: "2028-02-15" },
      current: { from: "2028-02-16", to: "2028-02-29" },
      next: { from: "2028-03-01", to: "2028-03-15" },
    });
  });

  it("первая половина марта: предыдущая — конец февраля, с его собственным числом дней", () => {
    expect(invoicePeriodChoices("2027-03-05").previous).toEqual({ from: "2027-02-16", to: "2027-02-28" });
    expect(invoicePeriodChoices("2028-03-05").previous).toEqual({ from: "2028-02-16", to: "2028-02-29" });
  });
});

describe("nextPeriod", () => {
  it("половинки счёта чередуются внутри месяца", () => {
    expect(nextPeriod(resolvePeriod("invoice_1_15", "2026-08-03"))).toEqual({ from: "2026-08-16", to: "2026-08-31", preset: "invoice_16_end" });
    expect(nextPeriod(resolvePeriod("invoice_16_end", "2026-08-20"))).toEqual({ from: "2026-09-01", to: "2026-09-15", preset: "invoice_1_15" });
  });

  it("invoice_16_end пересекает границу года", () => {
    expect(nextPeriod(resolvePeriod("invoice_16_end", "2026-12-20"))).toEqual({ from: "2027-01-01", to: "2027-01-15", preset: "invoice_1_15" });
  });

  it("месяц, квартал и год идут следом за `to`", () => {
    expect(nextPeriod(resolvePeriod("month", "2026-12-10"))).toEqual({ from: "2027-01-01", to: "2027-01-31", preset: "month" });
    expect(nextPeriod(resolvePeriod("quarter", "2026-08-10"))).toEqual({ from: "2026-10-01", to: "2026-12-31", preset: "quarter" });
    expect(nextPeriod(resolvePeriod("year", "2026-08-10"))).toEqual({ from: "2027-01-01", to: "2027-12-31", preset: "year" });
  });

  it("свой период сохраняет длину и обратим через previousPeriod", () => {
    const custom = resolvePeriod("custom", "x", { from: "2026-08-10", to: "2026-08-19" });
    expect(nextPeriod(custom)).toEqual({ from: "2026-08-20", to: "2026-08-29", preset: "custom" });
    expect(previousPeriod(nextPeriod(custom))).toEqual(custom);
  });

  it("шаг вперёд и назад возвращает туда же", () => {
    for (const preset of ["invoice_1_15", "invoice_16_end", "month", "quarter", "year"] as const) {
      const p = resolvePeriod(preset, "2026-08-20");
      expect(previousPeriod(nextPeriod(p)), preset).toEqual(p);
    }
  });
});

describe("invoicePeriodFor", () => {
  it("splits at the 15th", () => {
    expect(invoicePeriodFor("2026-08-03")).toEqual({ from: "2026-08-01", to: "2026-08-15" });
    expect(invoicePeriodFor("2026-08-16")).toEqual({ from: "2026-08-16", to: "2026-08-31" });
    expect(invoicePeriodFor("2026-02-20")).toEqual({ from: "2026-02-16", to: "2026-02-28" });
  });

  it("handles a leap year February", () => {
    expect(invoicePeriodFor("2028-02-20")).toEqual({ from: "2028-02-16", to: "2028-02-29" });
  });
});

describe("invoiceHalfKey", () => {
  it("половинки счёта названы своими именами", () => {
    expect(invoiceHalfKey("2026-09-01", "2026-09-15")).toBe("fuelHalfFirst");
    expect(invoiceHalfKey("2026-09-16", "2026-09-30")).toBe("fuelHalfSecond");
    expect(invoiceHalfKey("2026-02-16", "2026-02-28")).toBe("fuelHalfSecond");
    expect(invoiceHalfKey("2028-02-16", "2028-02-29")).toBe("fuelHalfSecond");
  });

  it("произвольный диапазон не выдаёт себя за половину счёта", () => {
    // Ровно случай сида: цена заведена на скользящие две недели. Раньше такой
    // период подписывался «вторая половина» только потому, что начинается не с
    // первого числа.
    expect(invoiceHalfKey("2026-09-07", "2026-09-20")).toBeNull();
    expect(invoiceHalfKey("2026-09-01", "2026-09-30")).toBeNull();
    expect(invoiceHalfKey("2026-09-16", "2026-09-29")).toBeNull();
    expect(invoiceHalfKey("2026-09-02", "2026-09-15")).toBeNull();
  });
});

describe("resolvePeriod / previous / last year", () => {
  it("invoice presets", () => {
    expect(resolvePeriod("invoice_16_end", "2026-08-20")).toEqual({ from: "2026-08-16", to: "2026-08-31", preset: "invoice_16_end" });
    expect(previousPeriod(resolvePeriod("invoice_1_15", "2026-08-20"))).toEqual({ from: "2026-07-16", to: "2026-07-31", preset: "invoice_16_end" });
    expect(previousPeriod(resolvePeriod("invoice_16_end", "2026-08-20"))).toEqual({ from: "2026-08-01", to: "2026-08-15", preset: "invoice_1_15" });
  });

  it("invoice_1_15 previousPeriod crosses a year boundary", () => {
    expect(previousPeriod(resolvePeriod("invoice_1_15", "2026-01-10"))).toEqual({ from: "2025-12-16", to: "2025-12-31", preset: "invoice_16_end" });
  });

  it("month/quarter/year", () => {
    expect(resolvePeriod("month", "2026-08-20")).toMatchObject({ from: "2026-08-01", to: "2026-08-31" });
    expect(resolvePeriod("quarter", "2026-08-20")).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(resolvePeriod("year", "2026-08-20")).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    expect(previousPeriod(resolvePeriod("month", "2026-01-10"))).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
  });

  it("custom keeps length", () => {
    expect(previousPeriod(resolvePeriod("custom", "x", { from: "2026-08-10", to: "2026-08-19" }))).toMatchObject({ from: "2026-07-31", to: "2026-08-09" });
  });

  it("same period last year", () => {
    expect(sameLastYear(resolvePeriod("invoice_16_end", "2026-08-20"))).toMatchObject({ from: "2025-08-16", to: "2025-08-31" });
    expect(sameLastYear(resolvePeriod("month", "2024-02-10"))).toMatchObject({ from: "2023-02-01", to: "2023-02-28" });
  });

  it("same period last year keeps the from-to span across a leap-day clamp", () => {
    expect(sameLastYear(resolvePeriod("custom", "x", { from: "2028-02-29", to: "2028-03-05" }))).toEqual({ from: "2027-02-28", to: "2027-03-05", preset: "custom" });
  });

  it("periodFromSearch defaults to current invoice period", () => {
    expect(periodFromSearch({}, "2026-09-15")).toMatchObject({ from: "2026-09-01", to: "2026-09-15", preset: "invoice_1_15" });
    expect(periodFromSearch({ preset: "custom", from: "2026-08-01", to: "2026-08-31" }, "2026-09-15")).toMatchObject({ from: "2026-08-01", to: "2026-08-31" });
    expect(periodFromSearch({ preset: "nonsense" }, "2026-09-16")).toMatchObject({ preset: "invoice_16_end" });
  });

  it("periodFromSearch swaps a reversed custom range", () => {
    expect(periodFromSearch({ preset: "custom", from: "2026-08-31", to: "2026-08-01" }, "2026-09-15")).toMatchObject({ from: "2026-08-01", to: "2026-08-31", preset: "custom" });
  });

  it("periodFromSearch falls back to today's invoice period for a calendar-invalid anchor", () => {
    expect(periodFromSearch({ anchor: "2026-13-40" }, "2026-09-15")).toEqual({ from: "2026-09-01", to: "2026-09-15", preset: "invoice_1_15" });
  });

  it("periodFromSearch falls back to the anchor's month for a calendar-invalid custom range", () => {
    expect(periodFromSearch({ preset: "custom", from: "2026-02-30", to: "2026-03-10" }, "2026-09-15")).toEqual({ from: "2026-09-01", to: "2026-09-30", preset: "month" });
  });
});

describe("isIsoDate", () => {
  it("accepts a real leap day", () => expect(isIsoDate("2028-02-29")).toBe(true));
  it("rejects a non-leap-year Feb 29", () => expect(isIsoDate("2026-02-29")).toBe(false));
  it("rejects a malformed month/day", () => expect(isIsoDate("2026-13-40")).toBe(false));
  it("accepts a well-formed date", () => expect(isIsoDate("2026-09-15")).toBe(true));
});

describe("invoicePeriodForRows — половина по большинству строк", () => {
  it("одна строка задним числом из первой половины не утаскивает счёт за 16–31", () => {
    const rows = ["2026-10-14T09:12", "2026-10-17T08:00", "2026-10-21T13:40", "2026-10-30T18:05"];
    expect(invoicePeriodForRows(rows, "2026-10-14")).toEqual({ from: "2026-10-16", to: "2026-10-31" });
  });
  it("строки только в первой половине — первая; без строк — по запасной дате", () => {
    expect(invoicePeriodForRows(["2026-10-02T10:00", "2026-10-15T10:00"], "2026-10-31")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(invoicePeriodForRows([], "2026-10-31")).toEqual({ from: "2026-10-16", to: "2026-10-31" });
  });
  it("поровну — более ранняя половина", () => {
    expect(invoicePeriodForRows(["2026-10-03T10:00", "2026-10-20T10:00"], "2026-10-20")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
  });
});
