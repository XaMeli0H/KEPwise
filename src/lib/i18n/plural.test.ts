import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { pluralWord } from "./plural";

const days = (l: "de" | "pl" | "ru" | "en", n: number) => `${n} ${pluralWord(t(l, "dfzDayForms"), n, l)}`;

describe("pluralWord (dfzDayForms)", () => {
  it("de: 1 Tag / N Tage", () => {
    expect(days("de", 1)).toBe("1 Tag");
    expect(days("de", 2)).toBe("2 Tage");
    expect(days("de", 9)).toBe("9 Tage");
  });
  it("pl: 1 dzień / 2–4 dni / 5+ dni", () => {
    expect(days("pl", 1)).toBe("1 dzień");
    expect(days("pl", 3)).toBe("3 dni");
    expect(days("pl", 5)).toBe("5 dni");
  });
  it("ru: 1 день / 2 дня / 5 дней", () => {
    expect(days("ru", 1)).toBe("1 день");
    expect(days("ru", 2)).toBe("2 дня");
    expect(days("ru", 5)).toBe("5 дней");
  });
  it("en: 1 day / 2 days", () => {
    expect(days("en", 1)).toBe("1 day");
    expect(days("en", 2)).toBe("2 days");
  });
  it("формы без категории — общая", () => expect(pluralWord("Tage", 1, "de")).toBe("Tage"));
});
