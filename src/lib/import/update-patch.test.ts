import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_SIDE_COLUMNS,
  VEHICLE_SIDE_COLUMNS,
  employeeUpdatePatch,
  employeeValues,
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
