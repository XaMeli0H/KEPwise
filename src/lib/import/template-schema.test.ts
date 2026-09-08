import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";
import type { EmploymentType } from "@/types/database";
import {
  BOOL_OPTIONS,
  TEMPLATE_SHEETS,
  TEMPLATE_VERSION,
  labelKeysOf,
  templateSheet,
} from "./template-schema";

describe("template sheets", () => {
  it("covers the three directions the client fills in", () => {
    expect(TEMPLATE_SHEETS.map((s) => s.key)).toEqual(["employees", "vehicles", "cards"]);
  });

  it("has a stable version for the marker sheet", () => {
    expect(TEMPLATE_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("finds a sheet by key and returns undefined for a foreign one", () => {
    expect(templateSheet("vehicles")?.columns.length).toBeGreaterThan(5);
    // @ts-expect-error — разбор чужого файла может подсунуть любой ключ
    expect(templateSheet("orders")).toBeUndefined();
  });

  it("carries a hidden record id on every sheet — по нему возвращённая строка узнаётся", () => {
    for (const sheet of TEMPLATE_SHEETS) {
      const id = sheet.columns[0];
      expect(id.key, sheet.key).toBe("record_id");
      expect(id.hidden).toBe(true);
    }
  });

  it("offers every employment type the database actually stores", () => {
    // Выгрузка вернула `managing_director`, которого не было в списке: значение
    // не читалось обратно и терялось при возврате файла. Список обязан покрывать
    // весь перечень, кроме «unknown» — это отсутствие ответа, а не выбор.
    const all: Exclude<EmploymentType, "unknown">[] = [
      "full_time",
      "part_time",
      "mini_job",
      "temporary",
      "lent_out",
      "borrowed",
      "managing_director",
    ];
    const offered = templateSheet("employees")!
      .columns.find((c) => c.key === "employment_type")!
      .options!.map((o) => o.value);
    expect([...offered].sort()).toEqual([...all].sort());
  });

  it("keeps column keys unique inside a sheet", () => {
    for (const sheet of TEMPLATE_SHEETS) {
      const keys = sheet.columns.map((c) => c.key);
      expect(new Set(keys).size, `дубль ключа на листе ${sheet.key}`).toBe(keys.length);
    }
  });

  it("marks exactly the identifying column of every sheet as required", () => {
    const required = Object.fromEntries(
      TEMPLATE_SHEETS.map((s) => [s.key, s.columns.filter((c) => c.required).map((c) => c.key)]),
    );
    expect(required).toEqual({
      employees: ["first_name"],
      vehicles: ["plate_number"],
      cards: ["card_number"],
    });
  });

  it("gives enum columns their options and leaves other columns without", () => {
    for (const sheet of TEMPLATE_SHEETS) {
      for (const col of sheet.columns) {
        if (col.type === "enum") {
          expect(col.options?.length, `${sheet.key}.${col.key}`).toBeGreaterThan(1);
        } else {
          expect(col.options, `${sheet.key}.${col.key}`).toBeUndefined();
        }
      }
    }
  });

  it("offers yes and no for the checkbox columns", () => {
    expect(BOOL_OPTIONS.map((o) => o.value)).toEqual(["true", "false"]);
  });
});

  it("splits vehicles by weight instead of asking for a body type", () => {
    const vehicles = templateSheet("vehicles")!;
    const keys = vehicles.columns.map((c) => c.key);
    // «Тип ТС» и «Дилер» убраны: класс делит парк до/свыше 3,5 т, а гарантию
    // задаёт дата — отдельные поля клиента только путали.
    expect(keys).not.toContain("vehicle_type");
    expect(keys).not.toContain("warranty_dealer_name");
    const cls = vehicles.columns.find((c) => c.key === "vehicle_class")!;
    expect(cls.options).toEqual([
      { value: "N1", labelKey: "tplClassUpTo35" },
      { value: "N2", labelKey: "tplClassOver35" },
    ]);
  });

  it("marks the columns whose list comes from the organization's own data", () => {
    const suggested = TEMPLATE_SHEETS.flatMap((s) =>
      s.columns.filter((c) => c.suggest).map((c) => `${s.key}.${c.key}:${c.suggest}`),
    );
    expect(suggested).toEqual([
      "employees.vehicle_ref:plates",
      "vehicles.make:makes",
      "vehicles.model:models",
      "vehicles.year:years",
      "vehicles.driver_ref:drivers",
      "cards.holder_ref:drivers",
    ]);
  });

describe("labels", () => {
  it("collects every i18n key the template writes into the file", () => {
    const keys = labelKeysOf();
    expect(keys).toContain("fleet");
    expect(keys).toContain("plateNumber");
    expect(keys).toContain("fuelDiesel");
    expect(keys).toContain("yes");
  });

  it("has every label in all six locales", () => {
    for (const key of labelKeysOf()) {
      for (const locale of LOCALES) {
        expect(messages[locale][key], `${key} отсутствует в ${locale}`).toBeTruthy();
      }
    }
  });
});