import { describe, it, expect } from "vitest";
import { intlLocale, formatDate } from "@/lib/i18n/datetime";

describe("intlLocale", () => {
  it("английский — европейский: день впереди месяца", () => {
    expect(intlLocale("en")).toBe("en-GB");
    // 14 сентября, а не 9 февраля: перепутанные день с месяцем в сроках
    // документов стоят дорого.
    expect(formatDate("2026-09-14T10:00:00Z", "Europe/Berlin", "en")).toBe("14/09/2026");
  });

  it("остальные пять локалей — как есть", () => {
    for (const l of ["de", "ru", "ro", "tr", "pl"]) expect(intlLocale(l)).toBe(l);
  });

  it("немецкий формат не изменился", () => {
    expect(formatDate("2026-09-14T10:00:00Z", "Europe/Berlin", "de")).toBe("14.09.2026");
  });
});
