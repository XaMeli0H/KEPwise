import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_SIDE_COLUMNS,
  VEHICLE_SIDE_COLUMNS,
  employeeRowClears,
  employeeUpdatePatch,
  employeeValues,
  entitlementFromRow,
  vehicleUpdatePatch,
  vehicleValues,
} from "./insert-values";
import { templateSheet, type TemplateSheetKey } from "./template-schema";
import type { EmployeeCandidate, VehicleCandidate } from "./schema";

/**
 * Сторож «поля импорта держать в согласии» (ночной QA 27.09, H1/H2).
 *
 * Ветка обновления строки из вернувшейся выгрузки держала СВОЙ список полей, и он
 * разъехался со вставкой молча: почта сотрудника (178) доезжала до новой карточки,
 * а правка почты в файле терялась; TÜV новой машины заводился, а новая дата HU у
 * существующей — нет. Ни сборка, ни тесты этого не видели.
 *
 * Теперь патч обновления — производная от значений вставки, а каждая колонка
 * шаблона обязана быть либо в патче, либо в явном списке «пишется своей
 * дорогой» с указанием, где именно.
 */

/** Правдоподобное значение для каждой колонки листа — такое, что нормализаторы его не выбросят. */
function fullRow(sheet: TemplateSheetKey): Record<string, unknown> {
  const overrides: Record<string, unknown> = {
    email: "ute.berg@example.de",
    iban: "DE89370400440532013000",
    tax_id: "12345678901",
    social_security_number: "12150180B123",
    licence_categories: "B, C1E",
    licence_country: "DE",
    nationality: "RO",
    birth_date: "1990-01-01",
    vin: "WDB9066331S123456",
  };
  const row: Record<string, unknown> = {};
  for (const col of templateSheet(sheet)!.columns) {
    if (col.key in overrides) row[col.key] = overrides[col.key];
    else if (col.type === "number") row[col.key] = 7;
    else if (col.type === "date") row[col.key] = "2027-03-31";
    else if (col.type === "bool") row[col.key] = true;
    else if (col.type === "enum") row[col.key] = col.options![0].value;
    else row[col.key] = `${col.key}-x`;
  }
  return row;
}

const withoutOrg = (v: Record<string, unknown>) =>
  Object.keys(v).filter((k) => k !== "organization_id").sort();

describe("сотрудник: обновление пишет те же колонки, что вставка", () => {
  const row = fullRow("employees") as EmployeeCandidate;

  it("набор колонок патча совпадает с набором вставки", () => {
    expect(Object.keys(employeeUpdatePatch(row, "Ute Berg")).sort()).toEqual(
      withoutOrg(employeeValues("org-1", row, "Ute Berg")),
    );
  });

  it("почта из файла доезжает до обновления (H1)", () => {
    expect(employeeUpdatePatch({ email: " neu@example.de " }, "Ute Berg").email).toBe("neu@example.de");
  });

  it("организация в патч не попадает: её держит условие UPDATE", () => {
    expect(employeeUpdatePatch(row, "Ute Berg")).not.toHaveProperty("organization_id");
  });

  it("каждая колонка шаблона либо в патче, либо пишется своей дорогой", () => {
    const patch = employeeUpdatePatch(row, "Ute Berg");
    const lost = templateSheet("employees")!
      .columns.map((c) => c.key)
      .filter((k) => !(k in patch) && !(k in EMPLOYEE_SIDE_COLUMNS));
    expect(lost).toEqual([]);
  });
});

describe("машина: обновление пишет те же колонки, что вставка, кроме осознанных отличий", () => {
  const row = fullRow("vehicles") as VehicleCandidate;

  it("отличия от вставки — только пробег (точкой журнала)", () => {
    const insert = withoutOrg(vehicleValues("org-1", row, "B-KEP 1"));
    const update = Object.keys(vehicleUpdatePatch(row)).sort();
    expect(insert.filter((k) => !update.includes(k))).toEqual(["current_odometer"]);
    expect(update.filter((k) => !insert.includes(k))).toEqual([]);
  });

  it("статус не подставляется умолчанием: машина в ремонте не становится «активной»", () => {
    expect(vehicleUpdatePatch({ plate_number: "B-KEP 1" })).not.toHaveProperty("status");
    expect(vehicleUpdatePatch({ status: "in_maintenance" }).status).toBe("in_maintenance");
  });

  it("госномер не подменяется ярлыком строки", () => {
    expect(vehicleUpdatePatch({ fleet_number: "12" } as VehicleCandidate)).not.toHaveProperty("plate_number");
  });

  it("каждая колонка шаблона либо в патче, либо пишется своей дорогой (TÜV — saveTuv, H2)", () => {
    const patch = vehicleUpdatePatch(row);
    const lost = templateSheet("vehicles")!
      .columns.map((c) => c.key)
      .filter((k) => !(k in patch) && !(k in VEHICLE_SIDE_COLUMNS));
    expect(lost).toEqual([]);
    expect(VEHICLE_SIDE_COLUMNS).toHaveProperty("tuv_until");
  });
});

/**
 * Поля анкеты (215) в файле. Адрес — тремя колонками; старая колонка «Adresse»
 * (одной строкой) по-прежнему принимается, разбирается тем же splitAddressLine и
 * переписывает ВСЕ три поля: иначе неразобранная строка легла бы в улицу рядом
 * со старыми PLZ/Ort другого адреса.
 */
describe("сотрудник: поля анкеты из файла", () => {
  it("старая колонка «Adresse» разбирается на улицу, PLZ и Ort", () => {
    const patch = employeeUpdatePatch({ address: "Oststr. 18, 07548 Gera" }, "Ute Berg");
    expect(patch).toMatchObject({
      address_street: "Oststr. 18",
      address_postal_code: "07548",
      address_city: "Gera",
    });
    // Старую колонку address импорт больше не пишет.
    expect(patch).not.toHaveProperty("address");
  });

  it("неразборная «Adresse» переписывает все три поля: строка в улицу, PLZ и Ort пустые", () => {
    const r: EmployeeCandidate = { address: "hinterm Bahnhof links", cleared: [] };
    const patch = employeeUpdatePatch(r, "Ute Berg");
    expect(patch.address_street).toBe("hinterm Bahnhof links");
    expect(patch.address_postal_code).toBe("");
    expect(patch.address_city).toBe("");
    // updateRow выбрасывает пустые строки из патча — пустые PLZ/Ort обязаны
    // доехать до базы как очистка, иначе старые значения останутся рядом.
    expect(employeeRowClears(r, patch)).toMatchObject({ address_postal_code: "", address_city: "" });
    expect(employeeRowClears(r, patch)).not.toHaveProperty("address_street");
  });

  it("«Adresse» в файле важнее трёх колонок рядом с ней", () => {
    const patch = employeeUpdatePatch(
      { address: "Oststr. 18, 07548 Gera", address_street: "Alt 1", address_city: "Jena" },
      "Ute Berg",
    );
    expect(patch).toMatchObject({ address_street: "Oststr. 18", address_postal_code: "07548", address_city: "Gera" });
  });

  it("пустые новые ячейки ничего не стирают", () => {
    const r: EmployeeCandidate = { first_name: "Ute", last_name: "Berg" };
    const patch = employeeUpdatePatch(r, "Ute Berg");
    for (const key of [
      "address_street", "address_postal_code", "address_city", "birth_name", "birth_place",
      "gender", "nationality", "weekly_hours", "probation", "probation_months",
      "other_employment", "other_employment_marginal",
    ]) {
      expect(patch, key).not.toHaveProperty(key);
    }
    expect(employeeRowClears(r, patch)).toEqual({});
  });

  it("гражданство приводится к коду ISO заглавными", () => {
    expect(employeeUpdatePatch({ nationality: "ro" }, "Ute Berg").nationality).toBe("RO");
    expect(employeeValues("org-1", { nationality: " pl " }, "Ute Berg").nationality).toBe("PL");
  });

  it("непонятое гражданство не пишется, но строку не роняет", () => {
    const patch = employeeUpdatePatch({ nationality: "Rumänien", phone: "+49 1" }, "Ute Berg");
    expect(patch).not.toHaveProperty("nationality");
    expect(patch.phone).toBe("+49 1");
  });

  it("пол, место рождения и часы — как в карточке", () => {
    const patch = employeeUpdatePatch(
      { gender: "w", birth_name: " Popescu ", birth_place: "Iași, RO", weekly_hours: 38.5 },
      "Ute Berg",
    );
    expect(patch).toMatchObject({ gender: "w", birth_name: "Popescu", birth_place: "Iași, RO", weekly_hours: 38.5 });
  });

  it("зависимые поля: «нет» у Probezeit и второй работы снимает месяцы и «geringfügig»", () => {
    const r: EmployeeCandidate = {
      probation: false,
      probation_months: 3,
      other_employment: false,
      other_employment_marginal: true,
    };
    const patch = employeeUpdatePatch(r, "Ute Berg");
    expect(patch.probation).toBe(false);
    expect(patch.other_employment).toBe(false);
    // null из патча updateRow выбросил бы — снятие идёт очисткой.
    expect(employeeRowClears(r, patch)).toMatchObject({ probation_months: null, other_employment_marginal: null });
  });

  it("месяцы Probezeit приводятся к 1–6, как в карточке", () => {
    expect(employeeUpdatePatch({ probation: true, probation_months: 9 }, "Ute Berg").probation_months).toBe(6);
  });

  it("опустевшая Probezeit в вернувшейся выгрузке снимает и её месяцы", () => {
    const r: EmployeeCandidate = { record_id: "e1", cleared: ["probation", "other_employment"] };
    expect(employeeRowClears(r, employeeUpdatePatch(r, "Ute Berg"))).toEqual({
      probation: null,
      probation_months: null,
      other_employment: null,
      other_employment_marginal: null,
    });
  });
});

describe("право отпуска из файла: что передаётся снимку прошлых лет", () => {
  const next = (r: EmployeeCandidate) => {
    const patch = employeeUpdatePatch(r, "Ute Berg");
    return entitlementFromRow(patch, employeeRowClears(r, patch));
  };

  it("новое число — снимок со сменой на него", () => {
    expect(next({ record_id: "e1", vacation_days_per_year: 28 })).toBe(28);
  });

  it("опустошённая ячейка — смена на «не указано» (null), снимок тоже нужен", () => {
    // Карточка снимает и при null: без снимка прошлые годы без своей строки
    // потеряли бы право, и перенос молча сдвинулся бы.
    expect(next({ record_id: "e1", cleared: ["vacation_days_per_year"] })).toBeNull();
  });

  it("право в файле не тронуто — снимка нет", () => {
    expect(next({ record_id: "e1", phone: "+49 1" })).toBeUndefined();
  });
});
