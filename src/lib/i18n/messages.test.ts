// src/lib/i18n/messages.test.ts
import { describe, expect, it } from "vitest";
import { LOCALES, LOCALE_LABELS, messages, resolveLocale, tFormat } from "./messages";

describe("locale parity", () => {
  it("defines all six interface languages", () => {
    expect([...LOCALES].sort()).toEqual(["de", "en", "pl", "ro", "ru", "tr"]);
  });
  it("every locale has the exact same key set as de (no missing/extra)", () => {
    const deKeys = Object.keys(messages.de).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(messages[locale]).sort()).toEqual(deKeys);
    }
  });
  it("has a display label for every locale", () => {
    for (const locale of LOCALES) {
      expect(LOCALE_LABELS[locale]?.length).toBeGreaterThan(0);
    }
  });
});

describe("resolveLocale", () => {
  it("returns a supported locale unchanged", () => {
    expect(resolveLocale("pl")).toBe("pl");
    expect(resolveLocale("ro")).toBe("ro");
  });
  it("falls back to de for null/unknown", () => {
    expect(resolveLocale(null)).toBe("de");
    expect(resolveLocale(undefined)).toBe("de");
    expect(resolveLocale("xx")).toBe("de");
  });
});

describe("tFormat", () => {
  it("interpolates {placeholders}", () => {
    expect(tFormat("en", "serviceIn", { km: "1,000" })).toBe("Service in 1,000 km");
  });
  it("keeps interpolation for any locale", () => {
    expect(tFormat("ro", "notifServiceDueTitle", { fleet: "B-29" })).toContain("B-29");
  });
});
