import { describe, expect, it } from "vitest";
import { fuelEntryPointTag, isFuelEntryTag, legacyMonthEndMoment } from "./month-point";

const TZ = "Europe/Berlin";

describe("legacyMonthEndMoment — где лежат точки месячных строк, записанные до метки", () => {
  it("последний день месяца, 23:59 по поясу фирмы", () => {
    // Август — летнее время (UTC+2): 31.08 23:59 по Берлину = 21:59 UTC.
    expect(legacyMonthEndMoment("2026-08", TZ)).toBe("2026-08-31T21:59:00.000Z");
    // Февраль — зимнее (UTC+1) и 28 дней.
    expect(legacyMonthEndMoment("2026-02-01", TZ)).toBe("2026-02-28T22:59:00.000Z");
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
