import { describe, expect, it } from "vitest";
import { finePeriodFromSearch, isFineDate, monthsBack, shiftDay } from "./period";

describe("период статистики штрафов", () => {
  it("по умолчанию — последние 12 месяцев, а не календарный год", () => {
    // Календарный год в январе показал бы пустую таблицу у фирмы, которая весь
    // декабрь получала письма: вопрос «кто копит штрафы» — про последний год.
    expect(finePeriodFromSearch({}, "2026-09-20")).toEqual({
      preset: "months12",
      from: "2025-09-20",
      to: "2026-09-20",
    });
  });

  it("этот год считается от первого января до сегодня", () => {
    expect(finePeriodFromSearch({ period: "year" }, "2026-09-20")).toEqual({
      preset: "year",
      from: "2026-01-01",
      to: "2026-09-20",
    });
  });

  it("свой период берёт обе даты из адреса", () => {
    expect(finePeriodFromSearch({ period: "custom", from: "2026-03-01", to: "2026-03-31" }, "2026-09-20")).toEqual({
      preset: "custom",
      from: "2026-03-01",
      to: "2026-03-31",
    });
  });

  it("перепутанные концы разворачивает, а не показывает пустую таблицу", () => {
    expect(finePeriodFromSearch({ period: "custom", from: "2026-03-31", to: "2026-03-01" }, "2026-09-20")).toMatchObject(
      { from: "2026-03-01", to: "2026-03-31" },
    );
  });

  it("мусор в адресе не роняет экран, а даёт умолчание", () => {
    expect(finePeriodFromSearch({ period: "custom", from: "2026-02-31", to: "вчера" }, "2026-09-20")).toMatchObject({
      preset: "months12",
    });
    expect(finePeriodFromSearch({ period: "quarter" }, "2026-09-20")).toMatchObject({ preset: "months12" });
  });

  it("високосный день не обрывает окно в 12 месяцев", () => {
    expect(monthsBack("2028-02-29", 12)).toBe("2027-03-01");
  });

  it("сдвиг суток переходит через границу месяца и года", () => {
    expect(shiftDay("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDay("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("несуществующую дату отличает от существующей", () => {
    expect(isFineDate("2026-02-30")).toBe(false);
    expect(isFineDate("2026-02-28")).toBe(true);
    expect(isFineDate(undefined)).toBe(false);
  });
});
