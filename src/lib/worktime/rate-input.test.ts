import { describe, expect, it } from "vitest";
import { isFirstOfMonth, isIsoDate, isValidRateInput, parseEuroCents } from "./rate-input";

describe("parseEuroCents", () => {
  it("принимает запятую и точку, до двух знаков", () => {
    expect(parseEuroCents("13,90")).toBe(1390);
    expect(parseEuroCents("13.90")).toBe(1390);
    expect(parseEuroCents("13,9")).toBe(1390);
    expect(parseEuroCents(" 603 ")).toBe(60300);
    expect(parseEuroCents("603,00")).toBe(60300);
    expect(parseEuroCents("0,05")).toBe(5);
  });
  it("отклоняет всё остальное", () => {
    for (const bad of ["", "13,999", "1.390,00", "13.900,5", "-1", "1,2,3", "abc", "13 90", "13,", ",5", "1e3", "123456"]) {
      expect(parseEuroCents(bad), bad).toBeNull();
    }
  });
});

describe("isValidRateInput", () => {
  const ok = { validFrom: "2028-01-01", wageCents: 1500, minijobLimitCents: 65000, source: "" };
  it("принимает обычную ставку", () => expect(isValidRateInput(ok)).toBe(true));
  it("отклоняет выдуманную дату и выход за рамки", () => {
    expect(isValidRateInput({ ...ok, validFrom: "2028-02-30" })).toBe(false);
    expect(isValidRateInput({ ...ok, wageCents: 50 })).toBe(false);
    expect(isValidRateInput({ ...ok, wageCents: 15.5 })).toBe(false);
    expect(isValidRateInput({ ...ok, minijobLimitCents: 650 })).toBe(false);
  });
  it("дата — только 1-е число месяца (учёт берёт ставку на 1-е)", () => {
    expect(isValidRateInput({ ...ok, validFrom: "2028-07-15" })).toBe(false);
    expect(isValidRateInput({ ...ok, validFrom: "2028-07-01" })).toBe(true);
    expect(isFirstOfMonth("2028-07-01")).toBe(true);
    expect(isFirstOfMonth("2028-07-02")).toBe(false);
    expect(isFirstOfMonth("2028-13-01")).toBe(false);
  });
  it("isIsoDate", () => {
    expect(isIsoDate("2028-01-01")).toBe(true);
    expect(isIsoDate("28-01-01")).toBe(false);
  });
});
