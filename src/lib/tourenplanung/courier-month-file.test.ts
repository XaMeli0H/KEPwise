import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { CourierState } from "./courier";
import { buildCourierMonth, type CourierMonth } from "./courier-month";
import { LEGEND_DE, buildCourierMonthWorkbook, defaultReportMonth, exportHidesNotes, monthMatrix, monthTitleDe, reportMonthOf, whereDe, withoutNotes } from "./courier-month-file";

const absent = (reason: "vacation" | "unpaid" | "sick" | "other"): CourierState =>
  ({ kind: "absent", absence: { reason } as never });

describe("defaultReportMonth", () => {
  it("прошлый месяц", () => {
    expect(defaultReportMonth("2026-10-11")).toBe("2026-09");
  });
  it("стык лет", () => {
    expect(defaultReportMonth("2026-01-05")).toBe("2025-12");
  });
});

describe("whereDe", () => {
  it("ведёт тур и несколько туров", () => {
    expect(whereDe({ kind: "drives", tours: [{ tour_id: "a", tour_number: "6405" }] })).toBe("Tour 6405 (fährt)");
    expect(
      whereDe({ kind: "drives", tours: [{ tour_id: "a", tour_number: "6405" }, { tour_id: "b", tour_number: "6406" }] }),
    ).toBe("Tour 6405 + 6406 (fährt)");
  });
  it("помогает", () => {
    expect(whereDe({ kind: "tour_help", tour_id: "a", tour_number: "6405", no_driver: false })).toBe("Tour 6405 (hilft)");
  });
  it("едет с водителем — с туром и без", () => {
    expect(whereDe({ kind: "rides_with", driver_name: "Meyer", tours: [{ tour_id: "a", tour_number: "6405" }] })).toBe(
      "Tour 6405 (fährt mit Meyer)",
    );
    expect(whereDe({ kind: "rides_with", driver_name: "Meyer", tours: [] })).toBe("fährt mit Meyer");
  });
  it("место, депо, свободный день", () => {
    expect(whereDe({ kind: "own_depot" })).toBe("Eigenes Depot");
    expect(whereDe({ kind: "other_place", label: "Depot Köln", custom: false })).toBe("Depot Köln");
    expect(whereDe({ kind: "frei" })).toBe("Frei");
  });
  it("отсутствие: отпуск и unbezahlt по имени, остальное — abwesend, больничный не выдаётся", () => {
    expect(whereDe(absent("vacation"))).toBe("Urlaub");
    expect(whereDe(absent("unpaid"))).toBe("unbezahlt");
    expect(whereDe(absent("other"))).toBe("abwesend");
    expect(whereDe(absent("sick"))).toBe("abwesend");
    expect(whereDe(absent("sick"))).not.toMatch(/krank/i);
  });
  it("не назначен и вне периода", () => {
    expect(whereDe({ kind: "unassigned" })).toBe("—");
    expect(whereDe({ kind: "outside" })).toBe("");
  });
});

const sheet: CourierMonth = {
  days: [
    { date: "2026-09-01", workday: true },
    { date: "2026-09-02", workday: true },
    { date: "2026-09-12", workday: false },
  ],
  rows: [
    {
      employee_id: "e1", name: "Ivanov", unfilled: 0,
      cells: [
        { date: "2026-09-01", kind: "drives", code: "6405", note: false },
        { date: "2026-09-02", kind: "help", code: "6405+", note: true },
        { date: "2026-09-12", kind: "blank", code: "", note: false },
      ],
    },
    {
      employee_id: "e2", name: "Popescu", unfilled: 1,
      cells: [
        { date: "2026-09-01", kind: "A", code: "A", note: false },
        { date: "2026-09-02", kind: "unfilled", code: "—", note: false },
        { date: "2026-09-12", kind: "blank", code: "", note: false },
      ],
    },
  ],
  legend: [{ code: "KÖL", label: "Depot Köln" }],
  unfilled: 1,
  trackingFrom: "2026-09-01",
  details: [],
};

describe("monthMatrix", () => {
  it("шапка: пустая первая ячейка, дальше номера дней", () => {
    expect(monthMatrix(sheet).header).toEqual(["", "1", "2", "12"]);
  });
  it("по строке на курьера: имя и коды клеток", () => {
    const { rows } = monthMatrix(sheet);
    expect(rows).toHaveLength(sheet.rows.length);
    expect(rows[0]).toEqual(["Ivanov", "6405", "6405+", ""]);
    expect(rows[1]).toEqual(["Popescu", "A", "—", ""]);
  });
});

describe("LEGEND_DE", () => {
  it("знаки листа есть, больничного «K» в файле нет", () => {
    const codes = LEGEND_DE.map((l) => l.code);
    for (const c of ["DEP", "U", "UU", "FR", "A", "—"]) expect(codes).toContain(c);
    expect(codes).not.toContain("K");
    expect(LEGEND_DE.map((l) => l.label).join(" ")).not.toMatch(/krank/i);
  });
});

describe("monthTitleDe", () => {
  it("месяц словами с годом", () => {
    expect(monthTitleDe("2026-10")).toBe("Oktober 2026");
    expect(monthTitleDe("2026-03")).toBe("März 2026");
  });
});

describe("Excel-файл", () => {
  // Настоящий расчёт месяца: больничный с заметкой — самый опасный день для файла наружу.
  const days = [
    { employee_id: "e1", name: "Ivanov", date: "2026-09-01", is_flex: true, entry: null, shadowed: false, note: "krank bis Fr",
      state: absent("sick") },
    { employee_id: "e1", name: "Ivanov", date: "2026-09-02", is_flex: true, entry: null, shadowed: false, note: "Schlüssel",
      state: { kind: "drives", tours: [{ tour_id: "a", tour_number: "6405" }] } as CourierState },
  ];
  const month = buildCourierMonth(days as never, {
    dates: ["2026-09-01", "2026-09-02"],
    workdays: new Set(["2026-09-01", "2026-09-02"]),
    today: "2026-10-11",
    trackingFrom: "2026-09-01",
    external: true,
    where: whereDe,
  });

  it("два листа; больничный — «A», без заметки и слова «krank»", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildCourierMonthWorkbook({
      title: "Kuriere FLEX · September 2026", company: "Firma", location: "Köln", stand: "11.10.2026 14:30", sheet: month,
    })) as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Monat", "Tage"]);
    const text: string[] = [];
    for (const ws of wb.worksheets) ws.eachRow((r) => r.eachCell((c) => text.push(String(c.value ?? ""))));
    expect(text).toContain("A");
    expect(text).toContain("abwesend");
    expect(text).toContain("Schlüssel");
    expect(text.join("|")).not.toMatch(/krank/i);
    expect(text.join("|")).toContain("Stand: 11.10.2026 14:30");
  });
});

describe("reportMonthOf", () => {
  it("мусор и далёкое будущее — прошлый месяц; ближайший будущий и прошлое — как есть", () => {
    const today = "2026-10-11";
    expect(reportMonthOf(null, today)).toBe("2026-09");
    expect(reportMonthOf("мусор", today)).toBe("2026-09");
    expect(reportMonthOf("2099-01", today)).toBe("2026-09");
    expect(reportMonthOf("2026-12", today)).toBe("2026-09");
    expect(reportMonthOf("2026-11", today)).toBe("2026-11");
    expect(reportMonthOf("2026-03", today)).toBe("2026-03");
  });
});

describe("Excel-файл платформенного аккаунта", () => {
  // Больничный вырезан читателем, день болезни — обычный день с заметкой.
  const days = [
    { employee_id: "e1", name: "Ivanov", date: "2026-09-01", is_flex: true, entry: null, shadowed: false, note: "krank bis Fr",
      state: { kind: "own_depot" } as CourierState },
    { employee_id: "e1", name: "Ivanov", date: "2026-09-13", is_flex: true, entry: null, shadowed: false, note: "Arzttermin",
      state: { kind: "unassigned" } as CourierState },
  ];
  it("заметка обычного дня не доезжает ни до одной ячейки обоих листов", async () => {
    const built = buildCourierMonth(days as never, {
      dates: ["2026-09-01", "2026-09-13"],
      workdays: new Set(["2026-09-01"]),
      today: "2026-10-11",
      trackingFrom: "2026-09-01",
      external: true,
      where: whereDe,
    });
    // Без снятия заметки расчёт её отдаёт: именно этот шаг и закрывает дыру.
    expect(built.details.map((d) => d.note)).toContain("krank bis Fr");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildCourierMonthWorkbook({
      title: "Kuriere FLEX · September 2026", company: "Firma", location: "", stand: "11.10.2026 14:30", sheet: withoutNotes(built, "anderer Ort"),
    })) as ArrayBuffer);
    const text: string[] = [];
    for (const ws of wb.worksheets) ws.eachRow((r) => r.eachCell((c) => text.push(String(c.value ?? ""))));
    expect(text.join("|")).not.toMatch(/krank|Arzttermin/);
    expect(wb.getWorksheet("Tage")!.rowCount).toBe(2); // шапка и день с назначением
  });

  it("место, вписанное руками, в файле — «anderer Ort»: ни текста, ни сокращения из него", async () => {
    const typed = [
      { employee_id: "e1", name: "Ivanov", date: "2026-09-01", is_flex: true, entry: null, shadowed: false, note: "",
        state: { kind: "other_place", label: "Arzt / krank zu Hause", custom: true } as CourierState },
      { employee_id: "e1", name: "Ivanov", date: "2026-09-02", is_flex: true, entry: null, shadowed: false, note: "",
        state: { kind: "other_place", label: "Depot Nord", custom: false } as CourierState },
    ];
    const built = buildCourierMonth(typed as never, {
      dates: ["2026-09-01", "2026-09-02"],
      workdays: new Set(["2026-09-01", "2026-09-02"]),
      today: "2026-10-11",
      trackingFrom: "2026-09-01",
      external: true,
      where: whereDe,
    });
    const read = async (sheet: CourierMonth) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await buildCourierMonthWorkbook({
        title: "Kuriere FLEX · September 2026", company: "Firma", location: "", stand: "11.10.2026 14:30", sheet,
      })) as ArrayBuffer);
      const text: string[] = [];
      for (const ws of wb.worksheets) ws.eachRow((r) => r.eachCell((c) => text.push(String(c.value ?? ""))));
      return text;
    };
    // Файл самой фирмы: вписанное название — содержание отчёта, оно остаётся.
    expect(await read(built)).toContain("Arzt / krank zu Hause");
    const hidden = await read(withoutNotes(built, "anderer Ort"));
    expect(hidden.join("|")).not.toMatch(/Arzt|krank|ARZ/);
    expect(hidden).toContain("anderer Ort");
    expect(hidden).toContain("Depot Nord");
    expect(hidden).toContain("NOR");
  });
});

describe("exportHidesNotes — кому файл идёт без заметок и вписанных мест", () => {
  it("платформенный аккаунт — всегда", () => {
    expect(exportHidesNotes({ platform: true, reader: "user" })).toBe(true);
    expect(exportHidesNotes({ platform: true, reader: "service" })).toBe(true);
  });
  it("человек только с «Отчётами» читает сервисным ключом — RLS заметок ему не показала бы, и файл не должен", () => {
    expect(exportHidesNotes({ platform: false, reader: "service" })).toBe(true);
  });
  it("человек с правом на план (свой читатель под RLS) получает заметки", () => {
    expect(exportHidesNotes({ platform: false, reader: "user" })).toBe(false);
  });
});

// Маршрут целиком тест не поднимает; здесь — что решение о заметках в нём одно и стоит там, где надо.
describe("маршрут выгрузки месяца — проводка", () => {
  const route = readFileSync("src/app/api/tourenplanung/courier-month/route.ts", "utf8");

  it("условие «без заметок» считается один раз и от читателя тоже", () => {
    expect(route).toContain("const platform = session.isPlatformAdmin;");
    expect(route).toContain("const noNotes = exportHidesNotes({ platform, reader: start.reader });");
    expect(route.match(/exportHidesNotes\(/g)).toHaveLength(1);
    expect(route.match(/session\.isPlatformAdmin/g)).toHaveLength(1);
  });

  it("вычистка стоит на широком условии, больничные и пометка в файле — только на платформенном аккаунте", () => {
    expect(route).toMatch(/noNotes \? withoutNotes\(built, t\("de", "cdPlaceHidden"\)\) : built/);
    expect(route).toContain("hideSick: platform");
    expect(route).toMatch(/note: platform \? t\("de", "sickProviderBlocked"\) : undefined/);
  });
});
