import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { CourierState } from "./courier";
import { buildCourierMonth, type CourierMonth } from "./courier-month";
import {
  LEGEND_DE, LEGEND_GREY_DE, NO_COURIERS_DE, buildCourierMonthWorkbook, defaultReportMonth, exportFileNotes, exportHidesNotes, monthMatrix,
  monthTitleDe, reportMonthOf, trackingLineDe, whereDe, withoutNotes,
} from "./courier-month-file";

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
    expect(whereDe({ kind: "tour_help", tour_id: "a", tour_number: "6405", no_driver: false })).toBe("Tour 6405 (Unterstützung)");
  });
  it("едет с водителем — с туром и без", () => {
    expect(whereDe({ kind: "rides_with", driver_name: "Meyer", tours: [{ tour_id: "a", tour_number: "6405" }] })).toBe(
      "Tour 6405 (fährt mit Meyer)",
    );
    expect(whereDe({ kind: "rides_with", driver_name: "Meyer", tours: [] })).toBe("fährt mit Meyer");
  });
  it("место, депо, свободный день", () => {
    expect(whereDe({ kind: "own_depot" })).toBe("Heimdepot");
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
  it("под номерами дней — дни недели, как в PDF", () => {
    // 01.09.2026 — вторник, 02.09 — среда, 12.09 — суббота.
    expect(monthMatrix(sheet).weekdays).toEqual(["", "Di", "Mi", "Sa"]);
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
    for (const c of ["HD", "U", "UU", "FR", "A", "—"]) expect(codes).toContain(c);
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

describe("trackingLineDe — строка под «Stand»", () => {
  const withStart = (trackingFrom: string | null): CourierMonth => ({ ...sheet, trackingFrom });
  it("учёт начался позже первого дня месяца — «Erfasst seit TT.MM.JJJJ»", () => {
    expect(trackingLineDe(withStart("2026-09-02"))).toBe("Erfasst seit 02.09.2026");
    // Месяц целиком до начала учёта (отчёт по умолчанию — прошлый месяц): строка та же.
    expect(trackingLineDe(withStart("2026-10-12"))).toBe("Erfasst seit 12.10.2026");
  });
  it("учёт не начат — «Noch nichts erfasst»", () => {
    expect(trackingLineDe(withStart(null))).toBe("Noch nichts erfasst");
  });
  it("месяц целиком после начала учёта — строки нет", () => {
    expect(trackingLineDe(withStart("2026-09-01"))).toBeNull();
    expect(trackingLineDe(withStart("2026-08-15"))).toBeNull();
  });
});

describe("Excel-файл объясняет серое и пустое", () => {
  /** Ячейки листа «Monat» строками: [[A, B, …], …]. */
  const monat = async (input: Partial<Parameters<typeof buildCourierMonthWorkbook>[0]> & { sheet: CourierMonth }) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildCourierMonthWorkbook({
      title: "Kuriere FLEX · September 2026", company: "Firma", location: "Köln", stand: "11.10.2026 14:30", ...input,
    })) as ArrayBuffer);
    const ws = wb.getWorksheet("Monat")!;
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (r) => {
      const out: string[] = [];
      r.eachCell({ includeEmpty: true }, (c) => out.push(String(c.value ?? "")));
      rows.push(out);
    });
    return { ws, rows, col1: rows.map((r) => r[0] ?? "") };
  };

  it("месяц начинается раньше учёта — под «Stand» стоит «Erfasst seit …»", async () => {
    const { col1 } = await monat({ sheet: { ...sheet, trackingFrom: "2026-09-02" } });
    const stand = col1.findIndex((v) => v.startsWith("Stand: "));
    expect(col1[stand + 1]).toBe("Erfasst seit 02.09.2026");
  });

  it("учёт не начат — «Noch nichts erfasst»", async () => {
    const { col1 } = await monat({ sheet: { ...sheet, trackingFrom: null } });
    expect(col1[col1.findIndex((v) => v.startsWith("Stand: ")) + 1]).toBe("Noch nichts erfasst");
  });

  it("месяц целиком после начала учёта — про учёт ни строки", async () => {
    const { col1 } = await monat({ sheet });
    expect(col1.some((v) => /Erfasst seit|Noch nichts erfasst/.test(v))).toBe(false);
  });

  it("в легенде есть серый образец с объяснением; у клетки образца — тот же серый, что у пустых клеток", async () => {
    const { ws, rows } = await monat({ sheet });
    const at = rows.findIndex((r) => r[1] === LEGEND_GREY_DE);
    expect(at).toBeGreaterThan(rows.findIndex((r) => r[0] === "Legende"));
    expect(rows[at][0]).toBe("");
    const swatch = ws.getRow(at + 1).getCell(1).fill as ExcelJS.FillPattern;
    // Пустая клетка Ivanov за 12.09 (нерабочий день): та же заливка.
    const nameRow = rows.findIndex((r) => r[0] === "Ivanov") + 1;
    const blank = ws.getRow(nameRow).getCell(4).fill as ExcelJS.FillPattern;
    expect(swatch.fgColor?.argb).toBe("FFE5E7EB");
    expect(blank.fgColor?.argb).toBe(swatch.fgColor?.argb);
  });

  it("курьеров в месяце нет — строка «Keine FLEX-Kuriere in diesem Monat.» вместо строк таблицы, курсивом", async () => {
    const { ws, rows, col1 } = await monat({ sheet: { ...sheet, rows: [], details: [], unfilled: 0 } });
    const at = col1.indexOf(NO_COURIERS_DE);
    // Сразу под шапкой: номера дней, дни недели, объяснение.
    expect(rows[at - 2].slice(1, 4)).toEqual(["1", "2", "12"]);
    expect(rows[at - 1].slice(1, 4)).toEqual(["Di", "Mi", "Sa"]);
    expect(ws.getRow(at + 1).font?.italic).toBe(true);
    expect(col1).toContain("Legende");
  });

  it("с курьерами строки-объяснения нет; шапка — номера дней и под ними дни недели, обе закреплены", async () => {
    const { ws, rows, col1 } = await monat({ sheet });
    expect(col1).not.toContain(NO_COURIERS_DE);
    const head = rows.findIndex((r) => r[1] === "1" && r[2] === "2");
    expect(rows[head + 1].slice(0, 4)).toEqual(["", "Di", "Mi", "Sa"]);
    expect(rows[head + 2][0]).toBe("Ivanov");
    expect(ws.views[0]).toMatchObject({ state: "frozen", xSplit: 1, ySplit: head + 2 });
  });

  it("пометки файла — по строке на каждую, между «Stand» и таблицей", async () => {
    const { col1 } = await monat({ sheet, notes: ["Erste Zeile.", "Zweite Zeile."] });
    const stand = col1.findIndex((v) => v.startsWith("Stand: "));
    expect(col1.slice(stand + 1, stand + 3)).toEqual(["Erste Zeile.", "Zweite Zeile."]);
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

describe("exportFileNotes — какие пометки несёт файл", () => {
  it("человек с правом на план — ни одной: его файл полный", () => {
    expect(exportFileNotes({ platform: false, reader: "user" })).toEqual([]);
  });
  it("человек только с «Отчётами» (сервисный читатель) — пометка, что файл без заметок", () => {
    expect(exportFileNotes({ platform: false, reader: "service" })).toEqual(["noNotes"]);
  });
  it("платформенный аккаунт — про больничные; читает сервисным ключом — обе строки", () => {
    expect(exportFileNotes({ platform: true, reader: "user" })).toEqual(["sick"]);
    expect(exportFileNotes({ platform: true, reader: "service" })).toEqual(["sick", "noNotes"]);
  });
  it("у каждого урезанного файла пометка есть, у полного — ни одной", () => {
    for (const platform of [false, true]) {
      for (const reader of ["user", "service"] as const) {
        const opts = { platform, reader };
        if (exportHidesNotes(opts)) expect(exportFileNotes(opts).length).toBeGreaterThan(0);
        else expect(exportFileNotes(opts)).toEqual([]);
      }
    }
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
    expect(route).toContain('sick: t("de", "sickProviderBlocked")');
  });

  it("пометки файла — из того же решения: читатель и платформа, немецкая подпись модуля из словаря", () => {
    expect(route).toContain("exportFileNotes({ platform, reader: start.reader })");
    expect(route).toContain('noNotes: tFormat("de", "cmFileNoNotes", { module: t("de", "scheduling") })');
    expect(route).toMatch(/^\s*notes,$/m);
  });
});
