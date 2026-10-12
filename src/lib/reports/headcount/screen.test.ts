import { describe, expect, it } from "vitest";
import { headcountNowIndex, headcountYearMonths, headcountYears, resolveHeadcountYear } from "./screen";
import type { HeadcountCell, HeadcountCounts } from "./model";

const counts = { total: 1 } as HeadcountCounts;

describe("headcountYears", () => {
  it("идёт с года первого приёма до текущего", () => {
    expect(headcountYears("2023-04-01", "2026-10-12")).toEqual([2023, 2024, 2025, 2026]);
  });
  it("не дальше 15 лет назад", () => {
    const years = headcountYears("1999-01-01", "2026-10-12");
    expect(years).toHaveLength(15);
    expect(years[0]).toBe(2012);
  });
  it("первый приём в будущем — только текущий год", () => {
    expect(headcountYears("2027-02-01", "2026-10-12")).toEqual([2026]);
  });
});

describe("resolveHeadcountYear", () => {
  const years = [2024, 2025, 2026];
  it("берёт год из списка", () => expect(resolveHeadcountYear("2024", years)).toBe(2024));
  it.each([undefined, null, "", "abc", "2019", "2031", "2025.5"])("кривое значение %s — текущий год", (raw) => {
    expect(resolveHeadcountYear(raw, years)).toBe(2026);
  });
});

describe("headcountYearMonths", () => {
  it("двенадцать месяцев, текущий кончается сегодня", () => {
    const months = headcountYearMonths(2026, "2026-10-12");
    expect(months).toHaveLength(12);
    expect(months[1]).toEqual({ month: "2026-02", start: "2026-02-01", end: "2026-02-28", current: false });
    expect(months[9]).toEqual({ month: "2026-10", start: "2026-10-01", end: "2026-10-12", current: true });
  });
  it("в прошлом году текущего месяца нет, февраль високосный", () => {
    const months = headcountYearMonths(2024, "2026-10-12");
    expect(months.some((m) => m.current)).toBe(false);
    expect(months[1].end).toBe("2024-02-29");
  });
});

describe("headcountNowIndex", () => {
  const year = (months: HeadcountCell[]) => ({ months });
  it("текущий год — последний посчитанный месяц, будущие пропускает", () => {
    expect(headcountNowIndex(year(["x", counts, counts, null, null]))).toBe(2);
  });
  it("полный год — декабрь", () => {
    expect(headcountNowIndex(year(Array<HeadcountCell>(12).fill(counts)))).toBe(11);
  });
  it("нет ни одного числа — null", () => {
    expect(headcountNowIndex(year(["x", "x", null]))).toBeNull();
  });
});
