import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { buildTemplateWorkbook } from "./template-file";
import { parseTemplateWorkbook } from "./template-parse";
import { TEMPLATE_SHEETS, templateSheet, type TemplateSheetKey } from "./template-schema";

type TemplateSheetRows = Partial<Record<TemplateSheetKey, Record<string, string | number>[]>>;

/** Заполняет скачанный шаблон так, как это сделал бы клиент в Excel. */
async function filled(
  rows: TemplateSheetRows,
  tweak?: (wb: ExcelJS.Workbook) => void,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(
    (await buildTemplateWorkbook("de")) as unknown as Parameters<typeof wb.xlsx.load>[0],
  );
  for (const [sheetKey, values] of Object.entries(rows)) {
    const sheet = TEMPLATE_SHEETS.find((s) => s.key === sheetKey)!;
    const ws = wb.getWorksheet(t("de", sheet.titleKey))!;
    values.forEach((row, i) => {
      for (const [key, value] of Object.entries(row)) {
        const at = sheet.columns.findIndex((c) => c.key === key) + 1;
        ws.getCell(3 + i, at).value = value as string;
      }
    });
  }
  tweak?.(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("parseTemplateWorkbook", () => {
  it("is not fooled by a foreign workbook", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Fahrzeuge");
    ws.addRow(["Kennzeichen", "Marke"]);
    ws.addRow(["B-KW 123", "Ford"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    expect(await parseTemplateWorkbook(buf)).toBeNull();
  });

  it("reads employees, composing the full name the app stores", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          {
            first_name: "Klaus",
            last_name: "Vogel",
            employment_type: t("de", "fullTime"),
            employed_since: "01.02.2021",
            is_flex: "Ja",
            iban: "DE89 3704 0044 0532 0130 00",
            vacation_days_per_year: "28",
          },
        ],
      }),
    );
    expect(parsed?.result.employees).toEqual([
      {
        row: 3,
        first_name: "Klaus",
        last_name: "Vogel",
        full_name: "Klaus Vogel",
        employment_type: "full_time",
        employed_since: "2021-02-01",
        is_flex: true,
        iban: "DE89 3704 0044 0532 0130 00",
        vacation_days_per_year: 28,
      },
    ]);
  });

  it("returns the job role and the pro-rata switch the way the card stores them", async () => {
    // Правило проекта: поле, появившееся у сотрудника, должно пережить круг
    // «выгрузка → Excel → загрузка». Здесь его и сторожим.
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          {
            first_name: "Ute",
            last_name: "Berg",
            job_role: t("de", "jobRoleAccountant"),
            vacation_prorated: "Nein",
          },
        ],
      }),
    );
    expect(parsed?.result.employees[0]).toMatchObject({
      full_name: "Ute Berg",
      job_role: "accountant",
      vacation_prorated: false,
    });
  });

  it("carries a genuine zero of extra kilometres", async () => {
    // Решение 49: «0» — законный ноль километров вне тура, а не пустая ячейка.
    // Отброшенный ноль оставил бы поле пустым, и ожидаемый пробег по водителю
    // не посчитался бы вовсе.
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          {
            first_name: "Ilie",
            last_name: "Zastinceanu",
            extra_km: 0,
          },
        ],
      }),
    );
    expect(parsed?.result.employees[0]).toMatchObject({ extra_km: 0 });
    expect(parsed?.issues).toEqual([]);
  });

  it("marks a cell the client emptied in a row that came from our export", async () => {
    // Файл всегда уходит заполненным, поэтому опустевшая ячейка в вернувшейся
    // строке — просьба стереть значение, а не отсутствие данных.
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          { record_id: "11111111-1111-1111-1111-111111111111", first_name: "Ute", last_name: "Berg" },
        ],
      }),
    );
    expect(parsed?.result.employees[0].cleared).toContain("phone");
    // Километры вне тура стираются тем же путём (решение 49): человек очистил
    // ячейку — значит просит снять значение.
    expect(parsed?.result.employees[0].cleared).toContain("extra_km");
    // Имя и служебные колонки в очистку не попадают никогда.
    expect(parsed?.result.employees[0].cleared).not.toContain("first_name");
    expect(parsed?.result.employees[0].cleared).not.toContain("record_id");
  });

  it("does not treat an empty cell as a request to clear in a foreign row", async () => {
    // Без record_id строка не из нашей выгрузки: пусто там значит «не знаю».
    const parsed = await parseTemplateWorkbook(
      await filled({ employees: [{ first_name: "Ute", last_name: "Berg" }] }),
    );
    expect(parsed?.result.employees[0].cleared).toBeUndefined();
  });

  it("reads vehicles with German numbers and dropdown values", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [
          {
            plate_number: "B-KW 1234",
            make: "Ford",
            current_odometer: "187.430",
            avg_fuel_consumption: "9,4",
            fuel_type: t("de", "fuelDiesel"),
            vehicle_class: "N1",
            status: t("de", "atBase"),
            tuv_until: "15.03.2027",
          },
        ],
      }),
    );
    expect(parsed?.result.vehicles[0]).toEqual({
      row: 3,
      plate_number: "B-KW 1234",
      make: "Ford",
      current_odometer: 187430,
      avg_fuel_consumption: 9.4,
      fuel_type: "diesel",
      vehicle_class: "N1",
      status: "at_base",
      tuv_until: "2027-03-15",
    });
  });

  it("carries the insurance policy through the vehicle sheet", async () => {
    // Полис живёт в документах авто, но в файле стоит рядом с машиной — как
    // ТÜV. Без этого возврат выгруженного файла терял бы страховку молча.
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [
          {
            plate_number: "B-KEP 1001",
            insurer: "HUK-COBURG",
            policy_number: "VS-4711-2026",
            insurance_kind: t("de", "insVollkasko"),
            insurance_until: "31.03.2027",
            deductible: "500",
            premium: "89,90",
            premium_period: t("de", "perMonth"),
          },
        ],
      }),
    );
    expect(parsed?.result.vehicles[0]).toMatchObject({
      plate_number: "B-KEP 1001",
      insurer: "HUK-COBURG",
      policy_number: "VS-4711-2026",
      insurance_kind: "vollkasko",
      insurance_until: "2027-03-31",
      deductible: 500,
      premium: 89.9,
      premium_period: "month",
    });
  });

  it("reads fuel cards", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        cards: [
          {
            card_number: "708123456",
            provider: "Hoyer",
            status: t("de", "fcStActive"),
            monthly_limit_liters: "1.200",
            holder_ref: "Klaus Vogel",
          },
        ],
      }),
    );
    expect(parsed?.result.cards[0]).toEqual({
      row: 3,
      card_number: "708123456",
      provider: "Hoyer",
      status: "active",
      monthly_limit_liters: 1200,
      holder_ref: "Klaus Vogel",
    });
  });

  it("survives columns the client moved around", async () => {
    const sheet = templateSheet("vehicles")!;
    const parsed = await parseTemplateWorkbook(
      await filled({ vehicles: [{ plate_number: "B-KW 1234", make: "Ford" }] }, (wb) => {
        const ws = wb.getWorksheet(t("de", "fleet"))!;
        // Клиент утащил «Marke» в самый конец — вместе со скрытым ключом.
        const at = sheet.columns.findIndex((c) => c.key === "make") + 1;
        const to = sheet.columns.length + 1;
        for (const row of [1, 2, 3]) {
          ws.getCell(row, to).value = ws.getCell(row, at).value;
          ws.getCell(row, at).value = null;
        }
      }),
    );
    expect(parsed?.result.vehicles[0]).toEqual({ row: 3, plate_number: "B-KW 1234", make: "Ford" });
  });

  it("ignores a column the client added of their own", async () => {
    const sheet = templateSheet("vehicles")!;
    const parsed = await parseTemplateWorkbook(
      await filled({ vehicles: [{ plate_number: "B-KW 1234" }] }, (wb) => {
        const ws = wb.getWorksheet(t("de", "fleet"))!;
        const at = sheet.columns.length + 2;
        ws.getCell(2, at).value = "Reifenwechsel";
        ws.getCell(3, at).value = "Winter";
      }),
    );
    expect(parsed?.result.vehicles[0]).toEqual({ row: 3, plate_number: "B-KW 1234" });
  });

  it("still reads an old file that carries the equipment columns removed on 11.12", async () => {
    const sheet = templateSheet("vehicles")!;
    const parsed = await parseTemplateWorkbook(
      await filled({ vehicles: [{ plate_number: "B-KW 1234", make: "Ford" }] }, (wb) => {
        const ws = wb.getWorksheet(t("de", "fleet"))!;
        const at = sheet.columns.length + 2;
        ws.getCell(1, at).value = "has_fire_extinguisher";
        ws.getCell(2, at).value = "Feuerlöscher";
        ws.getCell(3, at).value = "true";
      }),
    );
    expect(parsed?.result.vehicles[0]).toEqual({ row: 3, plate_number: "B-KW 1234", make: "Ford" });
  });

  it("falls back to the visible headers when the technical row is gone", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({ vehicles: [{ plate_number: "B-KW 1234", make: "Ford" }] }, (wb) => {
        const ws = wb.getWorksheet(t("de", "fleet"))!;
        ws.spliceRows(1, 1);
      }),
    );
    expect(parsed?.result.vehicles[0]).toMatchObject({ plate_number: "B-KW 1234", make: "Ford" });
  });

  it("skips empty rows and reports a row without its key value", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [{ plate_number: "B-KW 1234" }, {}, { make: "Ford" }],
      }),
    );
    expect(parsed?.result.vehicles).toHaveLength(1);
    expect(parsed?.issues).toEqual([
      { sheet: "vehicles", row: 5, column: "plate_number", reason: "required" },
    ]);
  });

  it("keeps the row when one cell is wrong and says which cell it was", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [{ plate_number: "B-KW 1234", fuel_type: "Diezel", year: "neu" }],
      }),
    );
    expect(parsed?.result.vehicles[0]).toEqual({ row: 3, plate_number: "B-KW 1234" });
    expect(parsed?.issues).toEqual([
      { sheet: "vehicles", row: 3, column: "year", reason: "value" },
      { sheet: "vehicles", row: 3, column: "fuel_type", reason: "value" },
    ]);
  });

  it("reports the sections it found so the preview can show them", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [{ first_name: "Klaus" }],
        vehicles: [{ plate_number: "B-KW 1234" }],
      }),
    );
    expect(parsed?.result.confidence).toBe(1);
    expect(parsed?.result.cards).toEqual([]);
  });

  it("does not let one driver end up on two vehicles", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [
          { plate_number: "B-KW 1", driver_ref: "Klaus Vogel" },
          { plate_number: "B-KW 2", driver_ref: "klaus  vogel" },
        ],
      }),
    );
    expect(parsed?.result.vehicles[0].driver_ref).toBe("Klaus Vogel");
    // Вторую машину оставляем, но без водителя: один водитель — одна машина.
    expect(parsed?.result.vehicles[1].driver_ref).toBeUndefined();
    expect(parsed?.result.vehicles[1].plate_number).toBe("B-KW 2");
    expect(parsed?.issues).toEqual([
      { sheet: "vehicles", row: 4, column: "driver_ref", reason: "duplicate" },
    ]);
  });

  it("still reads the classes that are no longer offered in the dropdown", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({ vehicles: [{ plate_number: "B-KW 1", vehicle_class: "N3" }] }),
    );
    expect(parsed?.result.vehicles[0].vehicle_class).toBe("N3");
    expect(parsed?.issues).toEqual([]);
  });

  it("points at a typo but keeps the value — решать человеку", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          {
            first_name: "Klaus",
            iban: "DE89 3704 0044 0532 0130 01", // контрольная сумма не сходится
            tax_id: "12 345 678 90", // 10 цифр вместо 11
            phone: "нет телефона",
          },
        ],
      }),
    );
    // Значение остаётся: возможно, клиент знает лучше — но он это увидит.
    expect(parsed?.result.employees[0].iban).toBe("DE89 3704 0044 0532 0130 01");
    expect(parsed?.issues).toEqual([
      { sheet: "employees", row: 3, column: "phone", reason: "suspect" },
      { sheet: "employees", row: 3, column: "tax_id", reason: "suspect" },
      { sheet: "employees", row: 3, column: "iban", reason: "suspect" },
    ]);
  });

  it("says nothing when the personal numbers are sound", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        employees: [
          {
            first_name: "Klaus",
            iban: "DE89 3704 0044 0532 0130 00",
            tax_id: "12 345 678 901",
            social_security_number: "12 190555 M 123",
            phone: "+49 170 5551234",
          },
        ],
      }),
    );
    expect(parsed?.issues).toEqual([]);
  });

  it("doubts a VIN of the wrong length and an impossible year", async () => {
    const parsed = await parseTemplateWorkbook(
      await filled({
        vehicles: [{ plate_number: "B-KW 1", vin: "WF0XXX", year: "1899" }],
      }),
    );
    expect(parsed?.issues).toEqual([
      { sheet: "vehicles", row: 3, column: "year", reason: "suspect" },
      { sheet: "vehicles", row: 3, column: "vin", reason: "suspect" },
    ]);
  });

  it("does not mistake one sheet for another when rows carry a record id", async () => {
    // Ключи `record_id` и `tour_number` есть и у сотрудников, и у машин: два
    // совпадения — и лист сотрудников уходил в разбор ещё и как автопарк, давая
    // ложные «нет госномера» на каждой строке выгрузки.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildTemplateWorkbook("de", {}, ["employees"], {
        employees: [{ record_id: "e-1", first_name: "Klaus", last_name: "Vogel" }],
      })) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const parsed = await parseTemplateWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed?.result.employees).toHaveLength(1);
    expect(parsed?.result.vehicles).toEqual([]);
    expect(parsed?.issues).toEqual([]);
  });

  it("reads a file that carries one direction only", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildTemplateWorkbook("de", {}, ["employees"])) as unknown as Parameters<
        typeof wb.xlsx.load
      >[0],
    );
    const sheet = templateSheet("employees")!;
    const ws = wb.getWorksheet(t("de", "employees"))!;
    ws.getCell(3, sheet.columns.findIndex((c) => c.key === "first_name") + 1).value = "Klaus";
    const parsed = await parseTemplateWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(parsed?.result.employees).toHaveLength(1);
    expect(parsed?.result.vehicles).toEqual([]);
    expect(parsed?.issues).toEqual([]);
  });
});

describe("лист «Bußgelder»", () => {
  const row = {
    occurred_on: "03.11.2021",
    occurred_time: "9:37",
    case_number: "TH9913-014828-21/8",
    violation: "Geschwindigkeitsüberschreitung",
    location: "Jena BAB 4",
    plate: "M VV 5821",
    driver: "Ionel Coban",
    amount: "25,00 Eur",
    status: "Bezahlt",
    status_on: "",
  };

  it("строки листа доезжают до result.fines как есть, дата — ISO", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["fines"], { fines: [row] });
    const parsed = await parseTemplateWorkbook(buf);
    expect(parsed?.issues).toEqual([]);
    expect(parsed?.result.fines).toHaveLength(1);
    expect(parsed?.result.fines[0]).toMatchObject({
      ...Object.fromEntries(Object.entries(row).filter(([key]) => key !== "status_on")), // пустая ячейка в кандидата не попадает
      occurred_on: "2021-11-03",
    });
    expect(parsed?.result.fines[0]).not.toHaveProperty("status_on");
    expect(parsed?.result.fines[0].amount).toBe("25,00 Eur");
  });

  it("строка без даты — issue required", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["fines"], { fines: [{ ...row, occurred_on: "" }] });
    const parsed = await parseTemplateWorkbook(buf);
    expect(parsed?.result.fines).toEqual([]);
    expect(parsed?.issues).toContainEqual({ sheet: "fines", row: 3, column: "occurred_on", reason: "required" });
  });

  it("проверка опечаток не трогает штрафы: «Kennzeichen» с мусором остаётся как есть", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["fines"], {
      fines: [{ ...row, driver: "?", amount: "Fragebogen", plate: "-" }],
    });
    const parsed = await parseTemplateWorkbook(buf);
    expect(parsed?.issues).toEqual([]);
    expect(parsed?.result.fines[0]).toMatchObject({ driver: "?", amount: "Fragebogen", plate: "-" });
  });

  it("ячейка времени Excel (Date на эпохе) даёт «09:37», а не дату 1899", async () => {
    // Генератор пишет значения строкой, поэтому ячейку-время кладём в книгу сами, как Excel.
    const buf = await filled({
      fines: [{ occurred_on: "03.11.2021", occurred_time: new Date(Date.UTC(1899, 11, 30, 9, 37)) as unknown as string }],
    }, (wb) => {
      // Как в Excel: у вставленной ячейки формат времени, поэтому читается Date, а не доля суток.
      wb.getWorksheet(t("de", "finesTplSheet"))!.getCell(3, 3).numFmt = "h:mm";
    });
    const parsed = await parseTemplateWorkbook(buf);
    expect(parsed?.result.fines[0].occurred_time).toBe("09:37");
  });

  it("нечитаемая дата не теряется: уходит в план строки текстом, без issue", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["fines"], {
      fines: [{ ...row, occurred_on: "08..11.2021", status_on: "abc" }],
    });
    const parsed = await parseTemplateWorkbook(buf);
    expect(parsed?.issues).toEqual([]);
    expect(parsed?.result.fines[0]).toMatchObject({ occurred_on: "08..11.2021", status_on: "abc" });
  });
});
