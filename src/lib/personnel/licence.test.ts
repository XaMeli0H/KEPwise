import { describe, expect, it } from "vitest";
import {
  LICENCE_CATEGORIES,
  formatLicenceCategories,
  isValidLicenceCountry,
  normalizeLicenceCountry,
  parseLicenceCategories,
  licenceCountryCode,
} from "./licence";

describe("parseLicenceCategories", () => {
  it("разбирает список через запятую и приводит к верхнему регистру", () => {
    expect(parseLicenceCategories("b, c1e")).toEqual(["B", "C1E"]);
  });

  it("принимает любые разделители: точку с запятой, слэш, пробелы", () => {
    // Кадровик копирует из письма или из скана — разделитель там какой угодно.
    expect(parseLicenceCategories("B; C1E / CE  D")).toEqual(["B", "C1E", "CE", "D"]);
  });

  it("выдаёт категории в каноническом порядке, а не в порядке ввода", () => {
    // Иначе одна и та же связка выглядит по-разному у разных людей.
    expect(parseLicenceCategories("CE, B, A1")).toEqual(["A1", "B", "CE"]);
  });

  it("убирает повторы", () => {
    expect(parseLicenceCategories("B, b, B")).toEqual(["B"]);
  });

  it("выбрасывает то, чего нет в списке категорий", () => {
    // «Х» кириллицей, «B1» (в Германии не выдаётся), мусор из вставки.
    expect(parseLicenceCategories("B, Х, B1, ???")).toEqual(["B"]);
  });

  it("пустая строка — пустой список, это не ошибка", () => {
    expect(parseLicenceCategories("")).toEqual([]);
    expect(parseLicenceCategories("   ")).toEqual([]);
  });

  it("знает категории для нашей отрасли", () => {
    // B — фургон до 3,5 т, C1 — до 7,5 т, CE — с прицепом.
    for (const c of ["B", "BE", "C1", "C1E", "C", "CE"]) {
      expect(LICENCE_CATEGORIES).toContain(c);
    }
  });
});

describe("formatLicenceCategories", () => {
  it("собирает обратно через запятую", () => {
    expect(formatLicenceCategories(["B", "C1E"])).toBe("B, C1E");
  });

  it("пустой список — пустая строка", () => {
    expect(formatLicenceCategories([])).toBe("");
  });

  it("круг «разобрал → собрал» не меняет значение", () => {
    // На этом стоит возврат файла импорта: выгрузили, не тронули, загрузили.
    const raw = "CE, B, A1";
    expect(parseLicenceCategories(formatLicenceCategories(parseLicenceCategories(raw)))).toEqual(
      parseLicenceCategories(raw),
    );
  });
});

describe("страна выдачи", () => {
  it("приводит к двум заглавным буквам", () => {
    expect(normalizeLicenceCountry(" de ")).toBe("DE");
    expect(normalizeLicenceCountry("ro")).toBe("RO");
  });

  it("отбрасывает лишние символы", () => {
    expect(normalizeLicenceCountry("D-E")).toBe("DE");
  });

  it("НЕ обрезает название страны до кода", () => {
    // «Rumänien» из кадрового файла обрезался бы до «RU» — Россия. Правдоподобно
    // с виду и неверно по сути: такое лучше отвергнуть, чем принять молча.
    expect(normalizeLicenceCountry("Rumänien")).not.toBe("RU");
    expect(isValidLicenceCountry(normalizeLicenceCountry("Rumänien"))).toBe(false);
    expect(isValidLicenceCountry(normalizeLicenceCountry("Österreich"))).toBe(false);
  });

  it("пустое значение допустимо — поле необязательное", () => {
    expect(isValidLicenceCountry("")).toBe(true);
  });

  it("принимает любой код ISO из двух букв, а не только знакомые нам страны", () => {
    // Водитель может приехать откуда угодно; выдумывать белый список стран —
    // значит однажды не дать завести человека.
    expect(isValidLicenceCountry("DE")).toBe(true);
    expect(isValidLicenceCountry("MD")).toBe(true);
    expect(isValidLicenceCountry("KZ")).toBe(true);
  });

  it("не принимает одну букву, три буквы и цифры", () => {
    expect(isValidLicenceCountry("D")).toBe(false);
    expect(isValidLicenceCountry("DEU")).toBe(false);
    expect(isValidLicenceCountry("D1")).toBe(false);
  });
});

describe("licenceCountryCode — код страны или ничего", () => {
  it("готовый код принимает", () => {
    expect(licenceCountryCode("ro")).toBe("RO");
    expect(licenceCountryCode(" DE ")).toBe("DE");
  });

  it("название страны кодом не считает", () => {
    // «Rumänien» → «RUMNIEN», это не код. Обрезать до двух букв нельзя: выйдет
    // «RU», то есть Россия — правдоподобно и молча неверно.
    expect(licenceCountryCode("Rumänien")).toBeNull();
    expect(licenceCountryCode("Österreich")).toBeNull();
    expect(licenceCountryCode("Польша")).toBeNull();
  });

  it("пустое значение — пустое, а не ошибка", () => {
    expect(licenceCountryCode("")).toBeNull();
    expect(licenceCountryCode("   ")).toBeNull();
  });

  it("код с точками и дефисами разбирает", () => {
    expect(licenceCountryCode("R.O.")).toBe("RO");
  });
});
