import { describe, expect, it } from "vitest";
import {
  editPointMoment,
  fuelEntryPointTag,
  fuelNumbersProblem,
  isFuelEntryTag,
  isFutureMonth,
  legacyMonthEndMoment,
  monthPointMoment,
} from "./month-point";

const TZ = "Europe/Berlin";

describe("monthPointMoment — точка месячной строки (ночной аудит 27.09, M1)", () => {
  it("прошедший месяц — его последний день 23:59 по поясу фирмы", () => {
    const now = new Date("2026-09-10T08:00:00Z");
    expect(monthPointMoment("2026-08", TZ, now)).toBe(legacyMonthEndMoment("2026-08", TZ));
    // 31.08 23:59 по Берлину = 21:59 UTC.
    expect(monthPointMoment("2026-08", TZ, now)).toBe("2026-08-31T21:59:00.000Z");
  });

  it("текущий месяц — момент ввода, а не конец месяца в будущем", () => {
    const now = new Date("2026-09-10T08:00:00Z");
    expect(monthPointMoment("2026-09", TZ, now)).toBe(now.toISOString());
    expect(Date.parse(monthPointMoment("2026-09-01", TZ, now))).toBeLessThanOrEqual(now.getTime());
  });
});

describe("isFutureMonth", () => {
  it("будущий месяц — да, текущий и прошлый — нет", () => {
    expect(isFutureMonth("2026-10", "2026-09-30")).toBe(true);
    expect(isFutureMonth("2027-05-01", "2026-09-30")).toBe(true);
    expect(isFutureMonth("2026-09", "2026-09-30")).toBe(false);
    expect(isFutureMonth("2026-08", "2026-09-01")).toBe(false);
  });
});

describe("fuelNumbersProblem — потолок пробега на пути топлива (M6)", () => {
  it("пробег выше MAX_ODOMETER — отказ с причиной", () => {
    expect(fuelNumbersProblem(12_345_678, 100)).toBe("odoTooHigh");
    expect(fuelNumbersProblem(2_000_001, 100)).toBe("odoTooHigh");
  });
  it("обычные числа проходят; пустой пробег правки — тоже", () => {
    expect(fuelNumbersProblem(143_644, 1240.5)).toBeNull();
    expect(fuelNumbersProblem(null, 10)).toBeNull();
    expect(fuelNumbersProblem(0, 0)).toBeNull();
  });
  it("минус и не-число — ошибка суммы, а не «Нет данных»", () => {
    expect(fuelNumbersProblem(-1, 10)).toBe("invalid_amount");
    expect(fuelNumbersProblem(100, -5)).toBe("invalid_amount");
    expect(fuelNumbersProblem(100, Number.NaN)).toBe("invalid_amount");
  });
});

describe("метка точки строки", () => {
  it("строка находит свою точку по метке, а лента машины метку не показывает", () => {
    const tag = fuelEntryPointTag("abc");
    expect(isFuelEntryTag(tag)).toBe(true);
    expect(isFuelEntryTag("заменили колесо")).toBe(false);
    expect(isFuelEntryTag("")).toBe(false);
  });
});

describe("editPointMoment — правка месячной строки не переносит показание на «сейчас» (T1, 27.09)", () => {
  // 10.09 ввели строку (точка на момент ввода), 15.09 обход показал больше, 20.09 поправили опечатку.
  const entryAt = "2026-09-10T08:00:00.000Z";
  const inspectionAt = Date.parse("2026-09-15T07:00:00.000Z");

  it("новая точка встаёт на момент прежней точки строки — раньше обхода 15.09", () => {
    const now = new Date("2026-09-20T12:00:00Z");
    const originalPointAt = monthPointMoment("2026-09", TZ, new Date(entryAt));
    const at = editPointMoment({ originalPointAt, entryRecordedAt: entryAt, periodMonth: "2026-09", tz: TZ, now });
    expect(at).toBe(entryAt);
    // Порядок журнала: строка(10.09) → обход(15.09) — отрицательного отрезка нет.
    expect(Date.parse(at)).toBeLessThan(inspectionAt);
    expect(at).not.toBe(now.toISOString());
  });

  it("прежней точки нет — момент, который строка получила при вводе", () => {
    const now = new Date("2026-09-20T12:00:00Z");
    expect(editPointMoment({ originalPointAt: null, entryRecordedAt: entryAt, periodMonth: "2026-09", tz: TZ, now })).toBe(entryAt);
  });

  it("правка в следующем месяце — точка остаётся 10.09, не 05.10 и не конец сентября", () => {
    const now = new Date("2026-10-05T09:00:00Z");
    const at = editPointMoment({ originalPointAt: entryAt, entryRecordedAt: entryAt, periodMonth: "2026-09", tz: TZ, now });
    expect(at).toBe(entryAt);
    const noPoint = editPointMoment({ originalPointAt: null, entryRecordedAt: entryAt, periodMonth: "2026-09", tz: TZ, now });
    expect(noPoint).toBe(entryAt);
  });

  it("строку за август завели 05.09 — точка на конец августа, и правка её там оставляет", () => {
    const createdAt = "2026-09-05T08:00:00.000Z";
    const now = new Date("2026-09-20T12:00:00Z");
    expect(editPointMoment({ originalPointAt: null, entryRecordedAt: createdAt, periodMonth: "2026-08", tz: TZ, now })).toBe(
      legacyMonthEndMoment("2026-08", TZ),
    );
  });

  it("прежняя точка в будущем (конец текущего месяца, код до 27.09) — берём момент ввода строки", () => {
    const now = new Date("2026-09-20T12:00:00Z");
    const at = editPointMoment({
      originalPointAt: legacyMonthEndMoment("2026-09", TZ),
      entryRecordedAt: entryAt,
      periodMonth: "2026-09",
      tz: TZ,
      now,
    });
    expect(at).toBe(entryAt);
  });
});
