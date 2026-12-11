import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LOCALES, messages } from "@/lib/i18n/messages";
import type { EmploymentType } from "@/types/database";
import {
  BOOL_OPTIONS,
  TEMPLATE_SHEETS,
  TEMPLATE_VERSION,
  labelKeysOf,
  legacyColumnsOf,
  templateSheet,
} from "./template-schema";

describe("template sheets", () => {
  it("covers the four directions the client fills in", () => {
    expect(TEMPLATE_SHEETS.map((s) => s.key)).toEqual(["employees", "vehicles", "cards", "inventory", "fines"]);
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
      // «Inventar»: номер может быть пустым (выдаст программа), название — нет.
      inventory: ["name"],
      // «Bußgelder»: строка без даты нарушения не опознаётся.
      fines: ["occurred_on"],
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

  it("has no route column: «via depot / straight home» left the employee card on 15.10", () => {
    expect(templateSheet("employees")!.columns.map((c) => c.key)).not.toContain("route_type");
  });

  it("carries the Personalfragebogen fields (215) and never the Schwerbehinderung", () => {
    const keys = templateSheet("employees")!.columns.map((c) => c.key);
    for (const key of [
      "address_street", "address_postal_code", "address_city", "birth_name", "birth_place",
      "gender", "nationality", "weekly_hours", "probation", "probation_months",
      "other_employment", "other_employment_marginal",
    ]) {
      expect(keys, key).toContain(key);
    }
    // Адрес одной строкой больше не выгружается: его заменили три колонки.
    expect(keys).not.toContain("address");
    // Schwerbehinderung — данные ст. 9 DSGVO (employee_hr_health), только hr и
    // только в карточке: в файл, который уносят по всему штату, не идёт.
    expect(keys.filter((k) => /schwer|disab|hr_health/i.test(k))).toEqual([]);
  });

  it("still reads the old one-line «Adresse» column of earlier files", () => {
    const legacy = legacyColumnsOf("employees").find((c) => c.key === "address");
    expect(legacy?.labelKey).toBe("address");
    expect(legacy?.type).toBe("text");
  });

  it("offers m, w and d for gender, labelled like the card", () => {
    const gender = templateSheet("employees")!.columns.find((c) => c.key === "gender")!;
    expect(gender.options).toEqual([
      { value: "m", labelKey: "genderM" },
      { value: "w", labelKey: "genderW" },
      { value: "d", labelKey: "genderD" },
    ]);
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
      "inventory.place:places",
      "fines.plate:plates",
      "fines.driver:drivers",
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

/**
 * Поля сущности, которые в шаблон импорта НЕ идут, и почему. Список правится
 * осознанно: новое поле в базе роняет тест, пока не решено, входит оно в файл
 * или нет. Иначе поле, добавленное в карточку, молча терялось бы при возврате
 * выгруженного файла — ни ошибки, ни строки в отчёте.
 */
const NOT_IN_TEMPLATE: Record<string, string[]> = {
  Employee: [
    "id", "organization_id", "created_at", "updated_at", // служебное
    "full_name", // собирается из имени и фамилии
    "is_driver", "is_active", // выводятся из данных, а не заполняются в файле
    "employed_until", "vacation_days_adjustment", "vacation_adjustment_year", // события, а не свойства
    "photo_path", "user_id", "onboarding", // файлы, доступ, прогресс — не для Excel
    "account_self_deleted_at", // человек сам удалил аккаунт (273) — ставит только программа
    "onboarding_first_marks", // время первых отметок приёма (205) ведёт триггер базы
    "archived_at", "archived_by", "archive_reason", "termination_type", // архив и увольнение — только из карточки
    "health_insurer_code", // код кассы (210) база выводит из текста кассы, а текст в файле есть
    // Marktzugang (210): пока не вводятся нигде — частная страховка ставится
    // текстом кассы («privat» → код PKV); агентство и часы понадобятся для
    // Eigenerklärung (этап 5), тогда и в карточку, и в файл.
    "private_insured", "agency_name",
    "address", // старый адрес одной строкой: с 215 — три колонки; старая колонка файла принимается разбором (legacyColumnsOf)
    "route_type", // «через депо / сразу домой» убран 15.10: колонка в базе осталась, код её не пишет
  ],
  Vehicle: [
    "id", "organization_id", "created_at", "updated_at", // служебное
    "fleet_number", // номер в парке выдаёт БД (миграция 063)
    "vehicle_type", // делим только по классу: до 3,5 т и после
    "assigned_employee_id", // водитель указывается именем (driver_ref)
    "client_tour_number", "tour_id", // тур — свойство водителя, не машины
    "geo_zone", "equipment_custom", "replacement_suggested_vehicle_id", // не для Excel
    "warranty_expires_at", "warranty_dealer_name", // гарантия — документ типа warranty (123); в файле warranty_until пишет документ
    "has_scanner", // сканер — у водителя (онбординг), из формы и файла убран (12.09)
    // Нормы расхода топлива и AdBlue — из формы и файла убраны (решение владельца №786).
    "avg_fuel_consumption", "avg_adblue_consumption",
    // Оснащение — из формы и файла убрано (решение владельца 11.12): что в машине
    // есть, показывает только обход (Abfahrtkontrolle).
    "has_fire_extinguisher",
    "has_cargo_net",
    "has_blaue_mappe",
    "has_warning_triangle",
    "has_first_aid_kit",
    "has_hand_truck",
    "has_safety_shoes",
    "has_safety_vest",
    "is_archived", "archived_at", "archived_by", "archive_reason", // архив — из карточки
    "photo_path", "image_key", // файлы
    // Marktzugang (210): пока только в карточке машины. В файл — следующим шагом
    // (масса у парка на 60 машин быстрее через Excel). «В парке с» в файле с 03.10:
    // без него лист «Использование машин» пуст за прошлые месяцы у импортированного парка.
    "gross_weight_kg", "ownership", "used_for_kep",
  ],
  VehicleDocument: [
    "id", "organization_id", "vehicle_id", "created_at", "updated_at", // служебное
    "doc_type", // тип задан самой колонкой листа, отдельного поля не нужно
    "issued_on", "file_path", "retention_until", // дата выдачи и скан — из карточки
  ],
  FuelCard: [
    "id", "organization_id", "created_at", "updated_at",
    "current_holder_id", // в файле держатель указывается именем (holder_ref)
    // Метка «KURIER N» убрана из листа решением владельца 21.09: дублирует номер
    // карты и ничего не значит для чтения. Колонка БД и её уникальный индекс
    // остаются — старые данные не трогаем, просто больше не заводим и не правим
    // через файл.
    "label",
  ],
};

/**
 * Колонка файла названа иначе, чем поле базы: в листе машины страховка соседствует
 * с ТÜV, поэтому «provider» там был бы непонятен.
 */
const ALIASES: Record<string, Record<string, string>> = {
  VehicleDocument: {
    provider: "insurer",
    number: "policy_number",
    expires_on: "insurance_until",
  },
};

/** Имена полей интерфейса из `src/types/database.ts`. */
function fieldsOf(name: string): string[] {
  const src = readFileSync("src/types/database.ts", "utf8");
  const body = src.slice(src.indexOf(`export interface ${name} {`));
  return [...body.slice(0, body.indexOf("\n}")).matchAll(/^\s{2}(\w+)[?]?:/gm)].map((m) => m[1]);
}

describe("поля сущностей и колонки шаблона", () => {
  it.each([
    ["Employee", "employees"],
    ["FuelCard", "cards"],
    ["Vehicle", "vehicles"],
    // Документы авто попадают в лист машины отдельными колонками — так уже
    // сделано с ТÜV. Сторож не покрывал этот тип, и страховка (087) молча
    // выпала из круга «выгрузка → Excel → загрузка».
    ["VehicleDocument", "vehicles"],
  ] as const)("%s: каждое поле либо в шаблоне, либо в списке исключений", (type, sheet) => {
    const columns = new Set(templateSheet(sheet)!.columns.map((c) => c.key));
    const excluded = new Set(NOT_IN_TEMPLATE[type]);
    const alias = ALIASES[type] ?? {};
    const forgotten = fieldsOf(type).filter(
      (f) => !columns.has(f) && !columns.has(alias[f] ?? f) && !excluded.has(f),
    );
    expect(forgotten, `поле есть в базе, но не проведено через импорт`).toEqual([]);
  });
});

describe("лист штрафов", () => {
  it("лист штрафов: ровно одна обязательная колонка — дата", () => {
    const sheet = TEMPLATE_SHEETS.find((s) => s.key === "fines")!;
    expect(sheet.columns.filter((c) => c.required).map((c) => c.key)).toEqual(["occurred_on"]);
    expect(sheet.columns.every((c) => c.type !== "enum")).toBe(true);
  });

  it("немецкие шапки — как в таблице фирм, буква в букву", () => {
    const sheet = TEMPLATE_SHEETS.find((s) => s.key === "fines")!;
    const de = (key: string) => messages.de[sheet.columns.find((c) => c.key === key)!.labelKey];
    expect(["case_number", "violation", "location", "occurred_on", "occurred_time", "plate", "driver", "amount", "status", "status_on"].map(de)).toEqual([
      "Aktenzeichen", "Verstoßart", "Ort", "Datum", "Uhrzeit", "Kennzeichen", "Fahrer", "Bußgeld", "Status", "Versand Datum",
    ]);
    expect(messages.de[sheet.titleKey]).toBe("Bußgelder");
  });
});
