import { describe, it, expect } from "vitest";
import { localeFromAcceptLanguage, resolveRequestLocale } from "./messages";

describe("localeFromAcceptLanguage", () => {
  it("picks the first supported language, ignoring region and q", () => {
    expect(localeFromAcceptLanguage("ru-RU,ru;q=0.9,en;q=0.8")).toBe("ru");
    expect(localeFromAcceptLanguage("pl,en")).toBe("pl");
    expect(localeFromAcceptLanguage("fr-FR,it;q=0.9,tr;q=0.5")).toBe("tr");
  });
  it("returns null when nothing matches / empty", () => {
    expect(localeFromAcceptLanguage("fr,it,es")).toBeNull();
    expect(localeFromAcceptLanguage("")).toBeNull();
    expect(localeFromAcceptLanguage(null)).toBeNull();
  });
});

describe("resolveRequestLocale", () => {
  it("explicit cookie wins over everything", () => {
    expect(
      resolveRequestLocale({ cookieLocale: "tr", profileLocale: "ru", acceptLanguage: "en" }),
    ).toBe("tr");
  });
  it("explicit non-default profile beats the browser", () => {
    expect(
      resolveRequestLocale({ cookieLocale: null, profileLocale: "ru", acceptLanguage: "en-US" }),
    ).toBe("ru");
  });
  it("default 'de' profile does NOT block the browser language", () => {
    expect(
      resolveRequestLocale({ cookieLocale: null, profileLocale: "de", acceptLanguage: "pl-PL" }),
    ).toBe("pl");
  });
  it("falls back to browser, then German", () => {
    expect(resolveRequestLocale({ acceptLanguage: "ro" })).toBe("ro");
    expect(resolveRequestLocale({ acceptLanguage: "fr" })).toBe("de");
    expect(resolveRequestLocale({})).toBe("de");
  });
  it("ignores an invalid cookie value", () => {
    expect(resolveRequestLocale({ cookieLocale: "xx", acceptLanguage: "tr" })).toBe("tr");
  });
});
