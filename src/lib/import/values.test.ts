import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { coerceCell, looksWrong, parseBool, parseDate, parseNumber, splitFullName } from "./values";
import { templateSheet, type TemplateSheetKey } from "./template-schema";

const column = (sheet: TemplateSheetKey, key: string) =>
  templateSheet(sheet)!.columns.find((c) => c.key === key)!;

describe("parseNumber", () => {
  it("reads German thousands and decimal separators", () => {
    expect(parseNumber("187.430")).toBe(187430);
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber("187 430 km")).toBe(187430);
  });
  it("passes numbers through and rejects text", () => {
    expect(parseNumber(42)).toBe(42);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("keine")).toBeNull();
  });
});

describe("parseDate", () => {
  it("reads the formats a German office actually types", () => {
    expect(parseDate("15.03.2021")).toBe("2021-03-15");
    expect(parseDate("1.4.2021")).toBe("2021-04-01");
    expect(parseDate("15/03/2021")).toBe("2021-03-15");
    expect(parseDate("2021-03-15")).toBe("2021-03-15");
  });
  it("takes the date Excel itself stores", () => {
    expect(parseDate(new Date(Date.UTC(2021, 2, 15)))).toBe("2021-03-15");
  });
  it("rejects what is not a date", () => {
    expect(parseDate("bald")).toBeNull();
    expect(parseDate("")).toBeNull();
  });
});

describe("parseBool", () => {
  it("understands the localized yes and no", () => {
    expect(parseBool("Ja")).toBe(true);
    expect(parseBool("да")).toBe(true);
    expect(parseBool("Nein")).toBe(false);
    expect(parseBool("nie")).toBe(false);
  });
  it("understands ticks and plain values", () => {
    expect(parseBool("x")).toBe(true);
    expect(parseBool(true)).toBe(true);
    expect(parseBool(1)).toBe(true);
    expect(parseBool(0)).toBe(false);
    expect(parseBool("")).toBeNull();
  });
});

describe("coerceCell", () => {
  it("время из Excel (Date на эпохе) в текстовой колонке — HH:MM, обычная дата — дата", () => {
    const col = column("fines", "occurred_time");
    expect(coerceCell(col, new Date(Date.UTC(1899, 11, 30, 9, 37)))).toEqual({ value: "09:37" });
    expect(coerceCell(col, new Date(Date.UTC(2024, 1, 27)))).toEqual({ value: "2024-02-27" });
  });

  it("дата в текстовой колонке становится датой словами, а не String(Date)", () => {
    const col = { key: "note", labelKey: "note", type: "text" } as never;
    expect(coerceCell(col, new Date(Date.UTC(2026, 6, 15)))).toEqual({ value: "2026-07-15" });
  });

  it("takes a value the way the server would take it", () => {
    expect(coerceCell(column("vehicles", "current_odometer"), "187.430")).toEqual({ value: 187430 });
    expect(coerceCell(column("vehicles", "tuv_until"), "15.03.2027")).toEqual({
      value: "2027-03-15",
    });
    expect(coerceCell(column("employees", "is_flex"), "Ja")).toEqual({ value: true });
    expect(coerceCell(column("employees", "first_name"), "  Klaus ")).toEqual({ value: "Klaus" });
  });

  it("understands a dropdown label in any of the six languages", () => {
    expect(coerceCell(column("vehicles", "fuel_type"), t("pl", "fuelDiesel"))).toEqual({
      value: "diesel",
    });
    expect(coerceCell(column("vehicles", "vehicle_class"), t("ru", "tplClassOver35"))).toEqual({
      value: "N2",
    });
  });

  it("reports what it cannot read and clears an emptied cell", () => {
    expect(coerceCell(column("vehicles", "year"), "neu")).toEqual({ error: true });
    expect(coerceCell(column("vehicles", "year"), "  ")).toEqual({});
  });
});

describe("canonical spelling", () => {
  it("brings plates and VIN to upper case", () => {
    expect(coerceCell(column("vehicles", "plate_number"), "b-im 7001")).toEqual({
      value: "B-IM 7001",
    });
    expect(coerceCell(column("vehicles", "vin"), "wf0xxxttgxkr12345")).toEqual({
      value: "WF0XXXTTGXKR12345",
    });
    expect(coerceCell(column("employees", "vehicle_ref"), "b-im 7001")).toEqual({
      value: "B-IM 7001",
    });
  });

  it("snaps a known make or model to its usual spelling", () => {
    expect(coerceCell(column("vehicles", "make"), "ford")).toEqual({ value: "Ford" });
    expect(coerceCell(column("vehicles", "make"), "MERCEDES BENZ")).toEqual({
      value: "Mercedes-Benz",
    });
    expect(coerceCell(column("vehicles", "model"), "transit custom")).toEqual({
      value: "Transit Custom",
    });
  });

  it("leaves an unknown make and any person's name exactly as typed", () => {
    expect(coerceCell(column("vehicles", "make"), "Zaporozhets")).toEqual({
      value: "Zaporozhets",
    });
    // Имена не выправляем: «van der Berg», «O'Brien», «MacLeod» — это не ошибки.
    expect(coerceCell(column("employees", "first_name"), "marek")).toEqual({ value: "marek" });
    expect(coerceCell(column("employees", "last_name"), "van der Berg")).toEqual({
      value: "van der Berg",
    });
  });
});

describe("looksWrong", () => {
  it("doubts a broken IBAN and a short VIN, trusts the sound ones", () => {
    expect(looksWrong("iban", "DE89 3704 0044 0532 0130 01")).toBe(true);
    expect(looksWrong("iban", "DE89 3704 0044 0532 0130 00")).toBe(false);
    expect(looksWrong("vin", "WF0XXX")).toBe(true);
    expect(looksWrong("vin", "WF0XXXTTGXKR12345")).toBe(false);
  });

  it("Personengruppenschlüssel: known codes pass, a mistyped one is highlighted (Marktzugang E2, 29.09)", () => {
    expect(looksWrong("personengruppe", "109")).toBe(false);
    expect(looksWrong("personengruppe", "101")).toBe(false);
    expect(looksWrong("personengruppe", "000")).toBe(false);
    expect(looksWrong("personengruppe", "Minijob")).toBe(true);
    expect(looksWrong("personengruppe", "10 9")).toBe(false);
  });

  it("spots a misspelled make but never guesses for the client", () => {
    // Само не переписываем: рядом с замечанием есть поле — решает человек.
    expect(looksWrong("make", "Mersedes")).toBe(true);
    expect(looksWrong("make", "Volkswagn")).toBe(true);
    expect(looksWrong("make", "Mercedes-Benz")).toBe(false);
    expect(looksWrong("make", "Ford")).toBe(false);
    // Незнакомая марка — не опечатка: справочник у нас заведомо неполный.
    expect(looksWrong("make", "Zaporozhets")).toBe(false);
  });
});

describe("splitFullName", () => {
  it("splits a composite name for the export", () => {
    expect(splitFullName("Adrian Costea")).toEqual({ first: "Adrian", last: "Costea" });
    // Составные фамилии остаются целыми: делим только по первому пробелу.
    expect(splitFullName("Klaus van der Berg")).toEqual({ first: "Klaus", last: "van der Berg" });
  });
  it("copes with a single word and with emptiness", () => {
    expect(splitFullName("Cher")).toEqual({ first: "Cher", last: "" });
    expect(splitFullName("  ")).toEqual({ first: "", last: "" });
  });
});

describe("подозрительные значения, найденные ночным прогоном", () => {
  it("1234 дня отпуска — это опечатка, а не отпуск", () => {
    // Реальный случай: «1.234» в немецкой записи разобралось в 1234 и молча
    // легло в карточку. Столько дней не бывает ни при каком договоре.
    expect(looksWrong("vacation_days_per_year", 1234)).toBe(true);
    expect(looksWrong("vacation_days_per_year", 61)).toBe(true);
  });

  it("нормальные отпускные цифры сомнений не вызывают", () => {
    for (const days of [0, 20, 24, 28, 30, 60]) {
      expect(looksWrong("vacation_days_per_year", days), `${days}`).toBe(false);
    }
  });

  it("отрицательный отпуск подозрителен", () => {
    expect(looksWrong("vacation_days_per_year", -5)).toBe(true);
  });

  it("имя целиком строчными — почти всегда небрежность", () => {
    expect(looksWrong("first_name", "ute")).toBe(true);
    expect(looksWrong("last_name", "berg")).toBe(true);
  });

  it("нормальные и составные имена не трогаем", () => {
    expect(looksWrong("first_name", "Ute")).toBe(false);
    expect(looksWrong("last_name", "van der Berg")).toBe(false);
    expect(looksWrong("last_name", "O'Brien")).toBe(false);
    expect(looksWrong("last_name", "Müller-Lüdenscheidt")).toBe(false);
  });

  it("фамилия капсом — обычная запись в документах, не придираемся", () => {
    // В немецких и румынских документах фамилия часто набрана заглавными.
    expect(looksWrong("last_name", "BERG")).toBe(false);
  });
});
