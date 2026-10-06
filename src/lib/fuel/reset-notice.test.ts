import { describe, expect, it } from "vitest";
import { FUEL_RESET_NOTICE_DAYS, isRecentReset, resetNoticeOf } from "./reset-notice";
import { parseCompanyOverview } from "@/lib/fuel-audit/company-overview";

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

describe("плашка «данные обнулены» — топливо одно на фирму (230)", () => {
  const now = new Date("2026-10-06T10:00:00Z");

  it("обнуление в голове видно в депо — без имени локации: грузить можно из любой", () => {
    // До 230 плашка депо говорила «обнулено в локации „GLS“, грузите там». С 230 обнуляется
    // общее топливо фирмы, и выписка из любой локации ложится в общее — имя было бы ложью.
    const head = parseCompanyOverview({ reset: { at: "2026-10-05T10:00:00Z", location: "GLS", self: false } });
    expect(resetNoticeOf(head, now)).toEqual({ at: "2026-10-05T10:00:00Z", location: null });
    const self = parseCompanyOverview({ reset: { at: "2026-10-05T10:00:00Z", location: "Depot", self: true } });
    expect(resetNoticeOf(self, now)?.location).toBeNull();
  });

  it("старое обнуление — плашки нет", () => {
    expect(resetNoticeOf(parseCompanyOverview({ reset: { at: "2026-08-01T10:00:00Z", location: "GLS", self: false } }), now)).toBeNull();
  });
});
