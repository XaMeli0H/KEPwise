import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import {
  BRAND_BLUE,
  BRAND_NAVY,
  buildTemplateWorkbook,
  HEADER_ROW,
  MARKER_SHEET,
  TEMPLATE_MAGIC,
  templateFileName,
} from "./template-file";
import { TEMPLATE_SHEETS, TEMPLATE_VERSION, templateSheet } from "./template-schema";

async function load(
  locale: "de" | "pl",
  suggestions?: Parameters<typeof buildTemplateWorkbook>[1],
) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(
    (await buildTemplateWorkbook(locale, suggestions)) as unknown as Parameters<
      typeof wb.xlsx.load
    >[0],
  );
  return wb;
}

describe("buildTemplateWorkbook", () => {
  it("has a sheet per direction plus help and the hidden marker", async () => {
    const wb = await load("de");
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      t("de", "employees"),
      t("de", "fleet"),
      t("de", "fcTitle"),
      t("de", "tplHelp"),
      MARKER_SHEET,
    ]);
    expect(wb.getWorksheet(MARKER_SHEET)?.state).toBe("hidden");
  });

  it("names the sheets in the language of whoever downloads it", async () => {
    const pl = await load("pl");
    expect(pl.worksheets[0].name).toBe(t("pl", "employees"));
    // Первая колонка — скрытый идентификатор, видимая шапка начинается со второй.
    expect(pl.worksheets[0].getRow(2).getCell(2).value).toContain(t("pl", "firstName"));
  });

  it("keeps technical column keys in a hidden first row", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const keys = templateSheet("vehicles")!.columns.map((c) => c.key);
    const row = ws.getRow(1);
    expect(row.hidden).toBe(true);
    expect(keys.map((_, i) => row.getCell(i + 1).value)).toEqual(keys);
  });

  it("writes localized headers and marks the required column", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "employees"))!;
    expect(ws.getRow(2).getCell(2).value).toBe(`${t("de", "firstName")} *`);
    expect(ws.getRow(2).getCell(3).value).toBe(t("de", "lastName"));
    expect(ws.getColumn(1).hidden).toBe(true);
  });

  it("keeps every list on the sheet that uses it", async () => {
    const wb = await load("de");
    for (const sheet of TEMPLATE_SHEETS) {
      const ws = wb.getWorksheet(t("de", sheet.titleKey))!;
      sheet.columns.forEach((col, i) => {
        if (col.type !== "enum" && col.type !== "bool") return;
        const dv = ws.getCell(3, i + 1).dataValidation;
        expect(dv?.type, `${sheet.key}.${col.key}`).toBe("list");
        // Ссылка на ЧУЖОЙ лист — то, из-за чего Google Sheets вис на загрузке.
        expect(dv?.formulae?.[0], `${sheet.key}.${col.key}`).not.toContain("!");
      });
    }
  });

  it("hides the marker sheet with a state every editor understands", async () => {
    const wb = await load("de");
    // `veryHidden` знает только Excel; Google Sheets на таком листе спотыкался.
    expect(wb.getWorksheet(MARKER_SHEET)?.state).toBe("hidden");
  });

  it("offers the localized values, commas and all", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const values: string[] = [];
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === "string") values.push(cell.value);
      });
    });
    // Значения живут диапазоном в скрытых колонках самого листа, а не строкой
    // через запятую: подпись с запятой такую строку разрывает.
    expect(values).toContain(t("de", "atBase"));
  });

  it("identifies itself so the import can tell our file from a foreign one", async () => {
    const wb = await load("de");
    const marker = wb.getWorksheet(MARKER_SHEET)!;
    expect(marker.getRow(1).getCell(1).value).toBe(TEMPLATE_MAGIC);
    expect(marker.getRow(1).getCell(2).value).toBe(TEMPLATE_VERSION);
    expect(marker.getRow(1).getCell(3).value).toBe("de");
  });

  it("maps every localized sheet name back to its technical key", async () => {
    const wb = await load("pl");
    const marker = wb.getWorksheet(MARKER_SHEET)!;
    const pairs: Record<string, unknown> = {};
    for (let r = 2; r <= 1 + TEMPLATE_SHEETS.length; r++) {
      pairs[String(marker.getRow(r).getCell(1).value)] = marker.getRow(r).getCell(2).value;
    }
    expect(pairs).toEqual({
      employees: t("pl", "employees"),
      vehicles: t("pl", "fleet"),
      cards: t("pl", "fcTitle"),
    });
  });
  it("writes one data validation per enum column, without overlapping ranges", async () => {
    // exceljs сортирует адреса как строки («H10» < «H3»), поэтому поячеечная
    // проверка выходила из writeBuffer двумя пересекающимися диапазонами —
    // Excel считает такой файл повреждённым и предлагает его «починить».
    const zip = await JSZip.loadAsync(await buildTemplateWorkbook("de"));
    const sheets = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    const counts: number[] = [];
    for (const name of sheets) {
      const xml = await zip.file(name)!.async("string");
      counts.push((xml.match(/<dataValidation /g) ?? []).length);
    }
    // По одной проверке на колонку: перечисления, галочки, даты и те подсказки,
    // у которых список есть всегда (годы, марки, модели).
    const ALWAYS_SUGGESTED = ["years", "makes", "models"];
    const expected = TEMPLATE_SHEETS.map(
      (s) =>
        s.columns.filter(
          (c) =>
            c.type === "enum" ||
            c.type === "bool" ||
            c.type === "date" ||
            (c.suggest && ALWAYS_SUGGESTED.includes(c.suggest)),
        ).length,
    );
    expect(counts.filter((n) => n > 0).sort((a, b) => a - b)).toEqual(
      expected.sort((a, b) => a - b),
    );
  });

  it("offers the organization's own makes and drivers without locking the cell", async () => {
    const wb = await load("de", { makes: ["Ford", "Fiat"], drivers: ["Klaus Vogel"] });
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const at = templateSheet("vehicles")!.columns.findIndex((c) => c.key === "make") + 1;
    const dv = ws.getCell(3, at).dataValidation;
    expect(dv?.type).toBe("list");
    // Справочника всех марок мира нет — список подсказывает, но не запирает.
    expect(dv?.showErrorMessage).toBeFalsy();

    const values: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => typeof c.value === "string" && values.push(c.value)));
    expect(values).toContain("Ford");
    expect(values).toContain("Klaus Vogel");
  });

  it("locks the columns that really are a closed list", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const at = templateSheet("vehicles")!.columns.findIndex((c) => c.key === "fuel_type") + 1;
    expect(ws.getCell(3, at).dataValidation?.showErrorMessage).toBe(true);
  });

  it("skips the list when the organization has nothing to suggest yet", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "employees"))!;
    // Госномера берутся только из парка компании: пустой парк — списка нет.
    const at = templateSheet("employees")!.columns.findIndex((c) => c.key === "vehicle_ref") + 1;
    expect(ws.getCell(3, at).dataValidation).toBeUndefined();
  });

  it("offers common makes even to a company with an empty fleet", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const at = templateSheet("vehicles")!.columns.findIndex((c) => c.key === "make") + 1;
    expect(ws.getCell(3, at).dataValidation?.type).toBe("list");
    const values: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => typeof c.value === "string" && values.push(c.value)));
    expect(values).toContain("Mercedes-Benz");
  });

  it("suggests recent years even without data from the organization", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const at = templateSheet("vehicles")!.columns.findIndex((c) => c.key === "year") + 1;
    expect(ws.getCell(3, at).dataValidation?.type).toBe("list");
    const values: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => values.push(String(c.value))));
    expect(values).toContain(String(new Date().getFullYear()));
  });

  it("checks that a date is a date and shows it the same way everywhere", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fleet"))!;
    const at = templateSheet("vehicles")!.columns.findIndex((c) => c.key === "tuv_until") + 1;
    const cell = ws.getCell(3, at);
    expect(cell.dataValidation?.type).toBe("date");
    expect(cell.numFmt).toBe("DD.MM.YYYY");
  });

  it("keeps long numbers as text so Excel does not turn them into 7,08E+08", async () => {
    const wb = await load("de");
    const ws = wb.getWorksheet(t("de", "fcTitle"))!;
    const at = templateSheet("cards")!.columns.findIndex((c) => c.key === "card_number") + 1;
    expect(ws.getCell(3, at).numFmt).toBe("@");
  });

  it("can hand out one direction at a time", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildTemplateWorkbook("de", {}, ["employees"])) as unknown as Parameters<
        typeof wb.xlsx.load
      >[0],
    );
    // Лист один, но справка и маркер на месте — файл остаётся узнаваемым.
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      t("de", "employees"),
      t("de", "tplHelp"),
      MARKER_SHEET,
    ]);
    const marker = wb.getWorksheet(MARKER_SHEET)!;
    expect(marker.getRow(1).getCell(1).value).toBe(TEMPLATE_MAGIC);
    expect(marker.getRow(2).getCell(1).value).toBe("employees");
  });

  it("puts the KEPwise logo on the help sheet", async () => {
    const wb = await load("de");
    expect(wb.model.media.filter((m) => m.type === "image")).toHaveLength(1);
    const help = wb.getWorksheet(t("de", "tplHelp"))!;
    expect(help.getImages()).toHaveLength(1);
    // Лист-справка читается как документ, а не как таблица.
    expect(help.views[0]?.showGridLines).toBe(false);
  });

  it("dresses the header row in the brand colours", async () => {
    const wb = await load("de");
    const header = wb.getWorksheet(t("de", "fleet"))!.getRow(HEADER_ROW);
    expect(header.font?.bold).toBe(true);
    expect(header.font?.color?.argb).toBe("FFFFFFFF");
    expect(header.fill).toMatchObject({ type: "pattern", fgColor: { argb: BRAND_NAVY } });
  });

  it("colours the sheet tabs so the file is recognizable at a glance", async () => {
    const wb = await load("de");
    for (const key of ["employees", "fleet", "fcTitle"]) {
      expect(wb.getWorksheet(t("de", key))!.properties.tabColor?.argb).toBe(BRAND_BLUE);
    }
  });

  it("can hand out what the system already knows, ready to be completed", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await buildTemplateWorkbook("de", {}, ["employees"], {
        employees: [
          { record_id: "e-1", first_name: "Klaus", last_name: "Vogel", employment_type: "full_time" },
          { record_id: "e-2", first_name: "Ana", is_flex: true, vacation_days_per_year: 28 },
        ],
      })) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const sheet = templateSheet("employees")!;
    const ws = wb.getWorksheet(t("de", "employees"))!;
    const at = (key: string) => sheet.columns.findIndex((c) => c.key === key) + 1;

    expect(ws.getCell(3, at("record_id")).value).toBe("e-1");
    expect(ws.getCell(3, at("first_name")).value).toBe("Klaus");
    // Перечисления и галочки выгружаются подписями — как в выпадающем списке.
    expect(ws.getCell(3, at("employment_type")).value).toBe(t("de", "fullTime"));
    expect(ws.getCell(4, at("is_flex")).value).toBe(t("de", "yes"));
    expect(ws.getCell(4, at("vacation_days_per_year")).value).toBe(28);
    expect(ws.getCell(4, at("last_name")).value).toBeNull();
  });
});

describe("templateFileName — имя файла с фирмой", () => {
  it("ставит название фирмы первым", () => {
    // Один офис нередко ведёт две фирмы: без названия в имени файла две
    // одинаковые «kepwise-de.xlsx» в загрузках путаются мгновенно.
    expect(templateFileName("Meier Logistik GmbH", undefined, "de")).toBe(
      "meier-logistik-gmbh-de.xlsx",
    );
  });

  it("добавляет направление, когда файл на один лист", () => {
    expect(templateFileName("Meier Logistik GmbH", "employees", "de")).toBe(
      "meier-logistik-gmbh-employees-de.xlsx",
    );
  });

  it("умляуты и знаки не ломают имя файла", () => {
    expect(templateFileName("Müller & Söhne KG", undefined, "de")).toBe("mueller-soehne-kg-de.xlsx");
  });

  it("нелатинское название не оставляет пустоты", () => {
    // Кириллица в имени файла ломает часть почтовых клиентов, поэтому она
    // выбрасывается — но пустое имя хуже безымянного.
    expect(templateFileName("Логистика", undefined, "ru")).toBe("kepwise-ru.xlsx");
  });

  it("без названия фирмы остаётся прежнее имя", () => {
    expect(templateFileName("", "vehicles", "de")).toBe("kepwise-vehicles-de.xlsx");
  });

  it("длинное название обрезается", () => {
    const long = "Internationale Speditions und Logistik Gesellschaft Nord West mbH und Co KG";
    const name = templateFileName(long, undefined, "de");
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith("-de.xlsx")).toBe(true);
  });
});

describe("название фирмы внутри книги", () => {
  it("уходит в свойства файла и в шапку справки", async () => {
    // Имя файла человек меняет или теряет при пересылке; подпись внутри
    // остаётся с файлом навсегда — а офис, ведущий две фирмы, смотрит именно
    // на неё, когда решает, куда этот файл заливать.
    const buffer = await buildTemplateWorkbook("de", {}, ["employees"], {}, "Meier Logistik GmbH");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);

    expect(wb.company).toBe("Meier Logistik GmbH");
    const help = wb.getWorksheet(t("de", "tplHelp"));
    expect(help?.getCell(2, 1).value).toBe("Meier Logistik GmbH");
  });

  it("без названия справка не ломается", async () => {
    const buffer = await buildTemplateWorkbook("de", {}, ["employees"], {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const help = wb.getWorksheet(t("de", "tplHelp"));
    expect(help?.getCell(2, 1).value).toBeNull();
  });
});
