import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import type { Employee } from "@/types/database";
import { employeeExportRow } from "./export-rows";
import { buildTemplateWorkbook, OPTIONS_COL } from "./template-file";
import { parseTemplateWorkbook } from "./template-parse";
import { employeeRowClears, employeeUpdatePatch } from "./insert-values";
import { TEMPLATE_SHEETS, templateSheet } from "./template-schema";
import { pruneCleared } from "./clearing";

/**
 * Круг «выгрузка → Excel → загрузка» для полей анкеты (215). Правило проекта
 * (import-fields-in-sync): поле, выпавшее из круга, теряется молча — ни ошибки,
 * ни строки в отчёте. Здесь файл собирается настоящим генератором и читается
 * настоящим разбором, как у клиента.
 */

const PERSONNEL = {
  address_street: "Oststr. 18",
  address_postal_code: "07548",
  address_city: "Gera",
  birth_name: "Popescu",
  birth_place: "Iași, Rumänien",
  gender: "w" as const,
  nationality: "RO",
  weekly_hours: 38.5,
  probation: true,
  probation_months: 6,
  other_employment: false,
  other_employment_marginal: null,
};

function employee(over: Partial<Employee> = {}): Employee {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    full_name: "Ana Ionescu",
    first_name: "Ana",
    last_name: "Ionescu",
    employee_code: "D07",
    phone: "+49 170 1234567",
    email: "ana@example.de",
    birth_date: "1990-04-02",
    employed_since: "2024-03-01",
    internship_started_on: null,
    employment_type: "full_time",
    job_role: "driver",
    is_flex: false,
    route_type: null,
    extra_km: null,
    licence_categories: ["B"],
    licence_country: "RO",
    vacation_days_per_year: 26,
    vacation_prorated: true,
    tax_id: "",
    social_security_number: "",
    health_insurance: "",
    personengruppe: null,
    iban: "",
    children_count: null,
    notes: "",
    address: "",
    ...PERSONNEL,
    ...over,
  } as Employee;
}

async function roundTrip(e: Employee) {
  const buf = await buildTemplateWorkbook("de", {}, ["employees"], {
    employees: [employeeExportRow(e, { withPersonalIds: true })],
  });
  const parsed = await parseTemplateWorkbook(Buffer.from(buf));
  const row = parsed!.result.employees[0];
  // Как в предпросмотре: «будет стёрто» остаётся только там, где в базе что-то есть.
  pruneCleared([row], new Map([[e.id, e as unknown as Record<string, unknown>]]));
  const patch = employeeUpdatePatch(row, row.full_name!);
  return { row, patch, clears: employeeRowClears(row, patch), issues: parsed!.issues };
}

describe("выгрузка сотрудника и её возврат без правок", () => {
  it("поля анкеты возвращаются теми же значениями, без замечаний и без очисток", async () => {
    const { patch, clears, issues } = await roundTrip(employee());
    expect(issues).toEqual([]);
    // other_employment_marginal пуст в базе — пустая ячейка ничего не пишет.
    const filled = Object.fromEntries(Object.entries(PERSONNEL).filter(([, v]) => v !== null));
    expect(patch).toMatchObject(filled);
    // Пустое в базе — пустое в файле — ничего не стирается. Единственное: «нет»
    // у второй работы снимает «geringfügig» (null поверх null — без потерь).
    expect(clears).toEqual({ other_employment_marginal: null });
  });

  it("«нет» у Probezeit доезжает как «нет», а не как пустота", async () => {
    const { patch } = await roundTrip(employee({ probation: false, probation_months: null }));
    expect(patch.probation).toBe(false);
  });

  it("«не указано» остаётся «не указано»: пустые ячейки ничего не пишут", async () => {
    const { patch, clears } = await roundTrip(
      employee({
        address_street: "",
        address_postal_code: "",
        address_city: "",
        birth_name: "",
        birth_place: "",
        gender: null,
        nationality: null,
        weekly_hours: null,
        probation: null,
        probation_months: null,
        other_employment: null,
        other_employment_marginal: null,
      }),
    );
    for (const key of Object.keys(PERSONNEL)) expect(patch, key).not.toHaveProperty(key);
    expect(clears).toEqual({});
  });

  it("ячейка, опустошённая в Excel, стирает поле анкеты", async () => {
    const e = employee();
    const buf = await buildTemplateWorkbook("de", {}, ["employees"], {
      employees: [{ ...employeeExportRow(e, { withPersonalIds: true }), birth_name: null, gender: null }],
    });
    const row = (await parseTemplateWorkbook(Buffer.from(buf)))!.result.employees[0];
    pruneCleared([row], new Map([[e.id, e as unknown as Record<string, unknown>]]));
    expect(employeeRowClears(row, employeeUpdatePatch(row, "Ana Ionescu"))).toEqual({
      birth_name: "",
      gender: null,
      other_employment_marginal: null, // от «нет» у второй работы, см. выше
    });
  });

  it("файл со старой колонкой «Anschrift» (до 215) всё ещё читается и разбирает адрес", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildTemplateWorkbook("de", {}, ["employees"])) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const ws = wb.getWorksheet(t("de", "employees"))!;
    const sheet = templateSheet("employees")!;
    const at = (key: string) => sheet.columns.findIndex((c) => c.key === key) + 1;
    // Старый файл: колонка с техническим ключом address там, где её больше нет.
    const old = sheet.columns.length + 1;
    ws.getCell(1, old).value = "address";
    ws.getCell(2, old).value = t("de", "address");
    ws.getCell(3, at("first_name")).value = "Ute";
    ws.getCell(3, old).value = "Oststr. 18, 07548 Gera";
    const parsed = await parseTemplateWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    const row = parsed!.result.employees[0];
    expect(row.address).toBe("Oststr. 18, 07548 Gera");
    expect(employeeUpdatePatch(row, "Ute")).toMatchObject({
      address_street: "Oststr. 18",
      address_postal_code: "07548",
      address_city: "Gera",
    });
  });

  it("непонятое гражданство подсвечивается ячейкой, а не уезжает в базу", async () => {
    const e = employee();
    const buf = await buildTemplateWorkbook("de", {}, ["employees"], {
      employees: [{ ...employeeExportRow(e, { withPersonalIds: true }), nationality: "Rumänien" }],
    });
    const parsed = (await parseTemplateWorkbook(Buffer.from(buf)))!;
    expect(parsed.issues).toContainEqual({ sheet: "employees", row: 3, column: "nationality", reason: "suspect" });
    expect(employeeUpdatePatch(parsed.result.employees[0], "Ana Ionescu")).not.toHaveProperty("nationality");
  });
});

describe("раскладка листа", () => {
  it("колонки данных не доходят до скрытых колонок выпадающих списков", () => {
    // С анкетой лист сотрудников вырос до 40 колонок — ровно туда, где лежали
    // значения списков. Первая же новая колонка затёрла бы их молча.
    for (const sheet of TEMPLATE_SHEETS) {
      expect(sheet.columns.length + 5, sheet.key).toBeLessThan(OPTIONS_COL);
    }
  });
});
