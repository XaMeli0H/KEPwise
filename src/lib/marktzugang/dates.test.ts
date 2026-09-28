import { describe, expect, it } from "vitest";
import { addDaysIso, addMonthsClamped, daysBetween } from "./dates";

describe("addMonthsClamped — зажим конца месяца (им же считает регламент мастерской)", () => {
  it("обычный случай: справка кассы 02.07 + 3 мес = 02.10", () => {
    expect(addMonthsClamped("2026-07-02", 3)).toBe("2026-10-02");
  });
  it("короткий месяц: 31.08 + 6 мес = 28.02, не 03.03", () => {
    expect(addMonthsClamped("2026-08-31", 6)).toBe("2027-02-28");
  });
  it("високосный год: 30.11.2027 + 3 мес = 29.02.2028", () => {
    expect(addMonthsClamped("2027-11-30", 3)).toBe("2028-02-29");
  });
  it("через год и декабрь", () => {
    expect(addMonthsClamped("2026-12-15", 12)).toBe("2027-12-15");
    expect(addMonthsClamped("2026-11-15", 2)).toBe("2027-01-15");
  });
});

describe("addDaysIso / daysBetween — календарные дни без часовых поясов", () => {
  it("90 дней Schuldnerverzeichnis через смену летнего времени", () => {
    expect(addDaysIso("2026-07-01", 90)).toBe("2026-09-29");
    expect(daysBetween("2026-10-20", "2026-10-30")).toBe(10);
  });
  it("в прошлое — отрицательно", () => {
    expect(daysBetween("2026-09-28", "2026-09-25")).toBe(-3);
  });
});
