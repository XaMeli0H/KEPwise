// Короткие дни недели из своего справочника (datetime.ts). Справочник нужен, чтобы сервер и
// браузер писали одно и то же: у Intl русский день в Node — «сб», в Safari — «Сб» (17.11.2026).
import { describe, expect, it } from "vitest";
import { formatWeekdayDay, weekdayShortAt, weekdayShortName, weekdayShortOfDay } from "./datetime";
import { LOCALES } from "./locales";
import { weekdayLabels } from "./calendar-grid";

// Понедельник…воскресенье. Сняты 17.11.2026 с сервера (Node 24, ICU 78.2) — их люди видят сегодня.
const MON_TO_SUN: Record<string, string[]> = {
  de: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
  ru: ["пн", "вт", "ср", "чт", "пт", "сб", "вс"],
  ro: ["lun.", "mar.", "mie.", "joi", "vin.", "sâm.", "dum."],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  tr: ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"],
  pl: ["pon.", "wt.", "śr.", "czw.", "pt.", "sob.", "niedz."],
};
// То, что в тот же день писал WebKit для русского: с заглавной. Наш ответ от движка не зависит.
const WEBKIT_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

describe("weekdayShortName", () => {
  it.each(LOCALES)("%s: все семь дней, с понедельника", (locale) => {
    expect([1, 2, 3, 4, 5, 6, 7].map((d) => weekdayShortName(d, locale))).toEqual(MON_TO_SUN[locale]);
  });

  it("0 и 7 — воскресенье; отрицательные и большие номера не падают", () => {
    expect(weekdayShortName(0, "de")).toBe("So");
    expect(weekdayShortName(7, "de")).toBe("So");
    expect(weekdayShortName(-1, "de")).toBe("Sa");
    expect(weekdayShortName(15, "de")).toBe("Mo");
  });

  it("русский день — со строчной, как на сервере, а не как в Safari", () => {
    const ours = [1, 2, 3, 4, 5, 6, 7].map((d) => weekdayShortName(d, "ru"));
    expect(ours).not.toEqual(WEBKIT_RU);
    expect(ours.map((s) => s.toLowerCase())).toEqual(WEBKIT_RU.map((s) => s.toLowerCase()));
  });

  it("незнакомый язык и тег с регионом — немецкий и по первым двум буквам", () => {
    expect(weekdayShortName(1, "xx")).toBe("Mo");
    expect(weekdayShortName(1, "en-GB")).toBe("Mon");
  });
});

describe("weekdayShortOfDay", () => {
  it("календарный день без сдвига пояса", () => {
    expect(weekdayShortOfDay("2026-09-14", "de")).toBe("Mo");
    expect(weekdayShortOfDay("2026-09-14", "ru")).toBe("пн");
    // 29.02.2028 — вторник.
    expect(weekdayShortOfDay("2028-02-29", "en")).toBe("Tue");
  });

  it("мусор вместо даты — пустая строка, не «Invalid Date»", () => {
    expect(weekdayShortOfDay("", "de")).toBe("");
    expect(weekdayShortOfDay("не дата", "de")).toBe("");
  });
});

describe("weekdayShortAt", () => {
  it("день недели — по поясу компании, а не по UTC", () => {
    // Пт 25.09.2026 23:30 UTC — в Берлине уже суббота 01:30.
    const at = new Date("2026-09-25T23:30:00Z");
    expect(weekdayShortAt(at, "Europe/Berlin", "de")).toBe("Sa");
    expect(weekdayShortAt(at, "UTC", "de")).toBe("Fr");
    expect(weekdayShortAt(at, null, "ru")).toBe("сб");
  });

  it("ночь перевода часов: 25.10.2026 01:30 UTC — в Берлине ещё воскресенье", () => {
    expect(weekdayShortAt(new Date("2026-10-25T01:30:00Z"), "Europe/Berlin", "de")).toBe("So");
    expect(weekdayShortAt(new Date("2026-10-25T23:30:00Z"), "Europe/Berlin", "de")).toBe("Mo");
  });
});

describe("готовые подписи", () => {
  it("formatWeekdayDay: «Mo 28» без точек сокращения", () => {
    expect(formatWeekdayDay("2026-09-28", "de")).toBe("Mo 28");
    expect(formatWeekdayDay("2026-09-28", "ru")).toBe("пн 28");
    expect(formatWeekdayDay("2026-09-28", "pl")).toBe("pon 28");
  });

  it("шапка календаря — с понедельника и без точек", () => {
    expect(weekdayLabels("ro")).toEqual(["lun", "mar", "mie", "joi", "vin", "sâm", "dum"]);
    expect(weekdayLabels("ru")).toEqual(["пн", "вт", "ср", "чт", "пт", "сб", "вс"]);
  });
});
