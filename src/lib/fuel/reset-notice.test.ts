import { describe, expect, it } from "vitest";
import { FUEL_RESET_NOTICE_DAYS, isRecentReset } from "./reset-notice";

describe("плашка «данные обнулены»", () => {
  const now = new Date("2026-09-22T10:00:00Z");

  it("вчерашнее обнуление показываем", () => {
    expect(isRecentReset("2026-09-21T10:00:00Z", now)).toBe(true);
  });

  it("на границе срока ещё показываем, за ней — нет", () => {
    const day = 24 * 60 * 60 * 1000;
    const edge = new Date(now.getTime() - FUEL_RESET_NOTICE_DAYS * day).toISOString();
    const past = new Date(now.getTime() - (FUEL_RESET_NOTICE_DAYS * day + 1000)).toISOString();
    expect(isRecentReset(edge, now)).toBe(true);
    expect(isRecentReset(past, now)).toBe(false);
  });

  it("мусор вместо даты не рисует плашку", () => {
    expect(isRecentReset("вчера", now)).toBe(false);
  });
});
