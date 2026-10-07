import { describe, expect, it } from "vitest";
import { monthCalendar, type MonthDay } from "./calendar";
import {
  applyMark,
  autoCode,
  buildUsageGrid,
  cellKey,
  PLAN_SINCE,
  resolveMarks,
  USAGE_MIN_KM,
  type UsageInput,
  type UsageMarkRow,
  type UsageVehicle,
} from "./grid";

const veh = (over: Partial<UsageVehicle> = {}): UsageVehicle => ({
  id: "v1",
  plate: "K-AB 1",
  fleetNumber: "1",
  fromDay: "2020-01-01",
  fromCreated: false,
  untilDay: null,
  ...over,
});

const input = (over: Partial<UsageInput> = {}): UsageInput => ({
  calendar: monthCalendar("2026-10", "mon_fri", "NW"),
  today: "2026-10-31",
  vehicles: [veh()],
  marks: [],
  km: new Map(),
  workshop: new Set(),
  planned: new Set(),
  ...over,
});

const mark = (day: string, code: UsageMarkRow["code"], createdAt: string, id = createdAt, vehicleId = "v1"): UsageMarkRow => ({
  vehicleId,
  day,
  code,
  createdAt,
  id,
});

const cellOf = (g: ReturnType<typeof buildUsageGrid>, day: string, row = 0) => g.rows[row].cells.find((c) => c.day === day)!;

describe("приоритет кода дня", () => {
  const v = veh();
  const day = "2026-10-05";

  it("ручная отметка сильнее всего", () => {
    const g = buildUsageGrid(
      input({
        vehicles: [v],
        marks: [mark(day, "S", "2026-10-05T10:00:00Z")],
        km: new Map([[cellKey("v1", day), 120]]),
        workshop: new Set([cellKey("v1", day)]),
        planned: new Set([cellKey("v1", day)]),
      }),
    );
    expect(cellOf(g, day)).toMatchObject({ code: "S", source: "manual", auto: "E", autoSource: "kepgeo", manual: "S" });
  });

  it("KEPgeo ≥ 5 км сильнее статуса ремонта", () => {
    const c = autoCode(v, day, "2026-10-31", new Map([[cellKey("v1", day), USAGE_MIN_KM]]), new Set([cellKey("v1", day)]), new Set());
    expect(c).toEqual({ code: "E", source: "kepgeo" });
  });

  it("меньше 5 км — не E; ремонт → W сильнее плана", () => {
    const c = autoCode(v, day, "2026-10-31", new Map([[cellKey("v1", day), 4.9]]), new Set([cellKey("v1", day)]), new Set([cellKey("v1", day)]));
    expect(c).toEqual({ code: "W", source: "status" });
  });

  it("план по машине и дню → E laut Tourenplanung; без плана → S", () => {
    expect(autoCode(v, day, "2026-10-31", new Map(), new Set(), new Set([cellKey("v1", day)]))).toEqual({ code: "E", source: "plan" });
    expect(autoCode(v, day, "2026-10-31", new Map(), new Set(), new Set())).toEqual({ code: "S", source: "default" });
    // Ключ другой машины эту не трогает.
    expect(autoCode(v, day, "2026-10-31", new Map(), new Set(), new Set([cellKey("v2", day)]))).toEqual({ code: "S", source: "default" });
  });

  it("план до PLAN_SINCE не считается: прошлое по сегодняшнему закреплению не выдумываем", () => {
    const early = "2026-08-31";
    expect(early < PLAN_SINCE).toBe(true);
    expect(autoCode(v, early, "2026-10-31", new Map(), new Set(), new Set([cellKey("v1", early)]))).toEqual({ code: "S", source: "default" });
    // KEPgeo — факт, он действует и раньше.
    expect(autoCode(v, early, "2026-10-31", new Map([[cellKey("v1", early), 50]]), new Set(), new Set())).toEqual({ code: "E", source: "kepgeo" });
  });

  it("будущий день — без автоматики", () => {
    expect(autoCode(v, "2026-10-20", "2026-10-19", new Map(), new Set(), new Set())).toBeNull();
  });
});

describe("ручные отметки", () => {
  it("последняя по времени побеждает, при равном времени — по id", () => {
    const m = resolveMarks([
      mark("2026-10-05", "W", "2026-10-05T10:00:00Z", "b"),
      mark("2026-10-05", "E", "2026-10-05T09:00:00Z", "z"),
      mark("2026-10-06", "E", "2026-10-06T09:00:00Z", "a"),
      mark("2026-10-06", "S", "2026-10-06T09:00:00Z", "b"),
    ]);
    expect(m.get(cellKey("v1", "2026-10-05"))).toBe("W");
    expect(m.get(cellKey("v1", "2026-10-06"))).toBe("S");
  });

  it("«авто» (code = null) возвращает автоматический код", () => {
    const day = "2026-10-05";
    const g = buildUsageGrid(
      input({
        marks: [mark(day, "W", "2026-10-05T10:00:00Z"), mark(day, null, "2026-10-05T11:00:00Z")],
        km: new Map([[cellKey("v1", day), 80]]),
      }),
    );
    expect(cellOf(g, day)).toMatchObject({ code: "E", source: "kepgeo", manual: null });
  });

  it("отметка на будущий день стоит, но в доли не входит", () => {
    const g = buildUsageGrid(input({ today: "2026-10-05", marks: [mark("2026-10-20", "W", "2026-10-05T10:00:00Z")] }));
    expect(cellOf(g, "2026-10-20").code).toBe("W");
    expect(cellOf(g, "2026-10-21").code).toBeNull();
    expect(g.rows[0].counted).toBe(2); // 1 и 2 октября; 5-е — сегодня, «vorläufig»
    expect(g.rows[0].shares.W).toBe(0);
  });
});

describe("сетка месяца", () => {
  it("праздник и выходные: F пуст и не редактируется, в доли не входит", () => {
    const g = buildUsageGrid(input());
    // 03.10.2026 — суббота, при пн–пт колонки нет; возьмём декабрь 2025.
    const dec = buildUsageGrid(input({ calendar: monthCalendar("2025-12", "mon_fri", "NW"), today: "2026-01-15" }));
    expect(cellOf(dec, "2025-12-25")).toMatchObject({ code: null, editable: false });
    expect(cellOf(dec, "2025-12-24")).toMatchObject({ code: null, editable: false });
    expect(dec.rows[0].counted).toBe(19);
    expect(dec.rows[0].shares.S).toBe(1);
    expect(g.rows[0].counted).toBe(22);
  });

  it("машина пришла в середине месяца и ушла в архив: пусто вне окна, доли от её дней", () => {
    const v = veh({ fromDay: "2026-10-12", untilDay: "2026-10-16" });
    const g = buildUsageGrid(
      input({ vehicles: [v], km: new Map([[cellKey("v1", "2026-10-12"), 30], [cellKey("v1", "2026-10-13"), 30]]) }),
    );
    expect(cellOf(g, "2026-10-09")).toMatchObject({ code: null, editable: false });
    expect(cellOf(g, "2026-10-19")).toMatchObject({ code: null, editable: false });
    expect(cellOf(g, "2026-10-16").code).toBe("S"); // день архива — ещё в парке
    expect(g.rows[0].counted).toBe(5);
    expect(g.rows[0].shares.E).toBeCloseTo(0.4);
    expect(g.rows[0].shares.S).toBeCloseTo(0.6);
  });

  it("машина вне месяца — не строка", () => {
    const g = buildUsageGrid(
      input({
        vehicles: [
          veh({ id: "old", untilDay: "2026-09-30" }),
          veh({ id: "new", fromDay: "2026-11-02" }),
          veh({ id: "weekend", fromDay: "2026-10-31", untilDay: "2026-10-31" }),
          veh({ id: "ok" }),
        ],
      }),
    );
    expect(g.rows.map((r) => r.vehicle.id)).toEqual(["ok"]);
  });

  it("текущий месяц: доли — до вчера, сегодня видно, но «vorläufig»", () => {
    const g = buildUsageGrid(
      input({ today: "2026-10-07", km: new Map([[cellKey("v1", "2026-10-06"), 10], [cellKey("v1", "2026-10-07"), 10]]) }),
    );
    expect(g.rows[0].counted).toBe(4); // 1, 2, 5, 6
    expect(g.rows[0].shares.E).toBeCloseTo(0.25);
    expect(cellOf(g, "2026-10-07")).toMatchObject({ code: "E", source: "kepgeo", editable: true });
    const i = g.rows[0].cells.findIndex((c) => c.day === "2026-10-07");
    expect(g.eByDay[i]).toBe(1);
    expect(cellOf(g, "2026-10-08").code).toBeNull();
  });

  it("первое число месяца: посчитанных дней нет — доли и итог «—» (counted = 0)", () => {
    const g = buildUsageGrid(input({ today: "2026-10-01", km: new Map([[cellKey("v1", "2026-10-01"), 50]]) }));
    expect(g.rows[0].counted).toBe(0);
    expect(g.counted).toBe(0);
    expect(cellOf(g, "2026-10-01").code).toBe("E");
  });

  it("будущий месяц: ничего не посчитано; дальше сегодня + 31 — не редактируется", () => {
    const g = buildUsageGrid(input({ calendar: monthCalendar("2026-11", "mon_fri", "NW"), today: "2026-10-20" }));
    expect(g.counted).toBe(0);
    expect(cellOf(g, "2026-11-20")).toMatchObject({ editable: true, code: null }); // ровно +31
    expect(cellOf(g, "2026-11-23")).toMatchObject({ editable: false, code: null });
    expect(applyMark(g, "v1", "2026-11-23", "E", "2026-10-20").rows[0].cells.find((c) => c.day === "2026-11-23")?.code).toBeNull();
  });

  it("E за день и сумма долей", () => {
    const day = "2026-10-05";
    const g = buildUsageGrid(
      input({
        today: "2026-10-06",
        vehicles: [veh({ id: "a" }), veh({ id: "b" }), veh({ id: "c" })],
        km: new Map([[cellKey("b", day), 10]]),
        planned: new Set([cellKey("a", day)]),
        workshop: new Set([cellKey("c", "2026-10-01")]),
      }),
    );
    const i = g.rows[0].cells.findIndex((c) => c.day === day);
    expect(g.eByDay[i]).toBe(2);
    expect(g.anyPlanE).toBe(true);
    expect(g.rows[0].planE).toBe(1);
    // a: E 1/3; b: E 1/3; c: W 1/3, S 2/3
    expect(g.totals.E).toBeCloseTo(0.67, 2);
    expect(g.totals.W).toBeCloseTo(0.33, 2);
    expect(g.totals.S).toBeCloseTo(2, 2);
  });

  it("пустой парк — пустая сетка без ошибок", () => {
    const g = buildUsageGrid(input({ vehicles: [] }));
    expect(g.rows).toEqual([]);
    expect(g.totals).toEqual({ E: 0, W: 0, S: 0 });
    expect(g.eByDay.every((n) => n === 0)).toBe(true);
  });

  it("anyFromCreated — примечание «ab Anlage im System»", () => {
    expect(buildUsageGrid(input({ vehicles: [veh({ fromCreated: true })] })).anyFromCreated).toBe(true);
    expect(buildUsageGrid(input()).anyFromCreated).toBe(false);
  });
});

describe("applyMark — отметка на экране без перезагрузки", () => {
  it("ставит, пересчитывает итоги и возвращает автоматику по «авто»", () => {
    const day = "2026-10-05";
    const g = buildUsageGrid(input({ today: "2026-10-06", km: new Map([[cellKey("v1", day), 40]]) }));
    expect(g.rows[0].shares.E).toBeCloseTo(1 / 3);
    const w = applyMark(g, "v1", day, "W", "2026-10-06");
    const c = w.rows[0].cells.find((x) => x.day === day)!;
    expect(c).toMatchObject({ code: "W", source: "manual", manual: "W" });
    expect(w.rows[0].shares.E).toBe(0);
    expect(w.rows[0].shares.W).toBeCloseTo(1 / 3);
    const back = applyMark(w, "v1", day, null, "2026-10-06");
    expect(back.rows[0].cells.find((x) => x.day === day)).toMatchObject({ code: "E", source: "kepgeo", manual: null });
    expect(back.rows[0].shares.E).toBeCloseTo(1 / 3);
  });

  it("нередактируемую ячейку не трогает", () => {
    const cal: MonthDay[] = monthCalendar("2025-12", "mon_fri", "NW");
    const g = buildUsageGrid(input({ calendar: cal, today: "2026-01-10" }));
    const after = applyMark(g, "v1", "2025-12-25", "E", "2026-01-10");
    expect(after.rows[0].cells.find((x) => x.day === "2025-12-25")?.code).toBeNull();
  });
});

describe("лист выгрузки", () => {
  it("как на бумаге: Nr, Kennzeichen, дни, Total E/W/S; строка Total; F/B пусты", async () => {
    const { buildUsageSheet } = await import("./sheet");
    const calendar = monthCalendar("2025-12", "mon_fri", "NW");
    const grid = buildUsageGrid(
      input({
        calendar,
        today: "2026-01-10",
        vehicles: [veh({ plate: "K-AB 2" }), veh({ id: "v2", plate: "K-AB 10" })],
        km: new Map([[cellKey("v1", "2025-12-01"), 20]]),
      }),
    );
    const sheet = buildUsageSheet({ calendar, grid, title: "Dezember 2025 – 19 Werktage", totalLabel: "Total", plateLabel: "Kennzeichen", notes: [] });
    expect(sheet.headers.slice(0, 3)).toEqual(["Nr", "Kennzeichen", "01.12"]);
    expect(sheet.headers).toContain("F 25.12");
    expect(sheet.headers).toContain("B 24.12");
    expect(sheet.headers.slice(-3)).toEqual(["Total E", "Total W", "Total S"]);
    expect(sheet.rows[0].slice(0, 3)).toEqual([1, "K-AB 2", "E"]);
    const f = sheet.headers.indexOf("F 25.12");
    expect(sheet.rows[0][f]).toBeNull();
    expect(sheet.offColumns).toContain(f);
    expect(sheet.rows[sheet.totalRow][1]).toBe("Total");
    expect(sheet.rows[sheet.totalRow][2]).toBe(1);
    expect(sheet.rows[sheet.totalRow][f]).toBeNull();
    // 1/19 у первой машины + 0 у второй.
    expect(sheet.rows[sheet.totalRow][sheet.shareCol]).toBeCloseTo(0.05, 2);
    expect(sheet.rows[0][sheet.shareCol]).toBeCloseTo(0.05, 2);
  });

  it("будущий месяц: Total E/W/S пусты, не 0,00", async () => {
    const { buildUsageSheet } = await import("./sheet");
    const calendar = monthCalendar("2026-11", "mon_fri", "NW");
    const grid = buildUsageGrid(input({ calendar, today: "2026-10-20" }));
    const sheet = buildUsageSheet({ calendar, grid, title: "", totalLabel: "Total", plateLabel: "Kennzeichen", notes: [] });
    expect(sheet.rows[sheet.totalRow].slice(sheet.shareCol)).toEqual([null, null, null]);
    expect(sheet.rows[0].slice(sheet.shareCol)).toEqual([null, null, null]);
  });
});

describe("примечания и пустой лист", () => {
  const base = { anyPlanE: false, kepgeo: "ok" as const, federalStateMissing: false, anyFromCreated: false, planSinceNote: null, multiDepot: false };

  it("парк из импорта без «в парке с»: пустой лист называет причину и число машин", async () => {
    const { usageEmptyNote } = await import("./sheet");
    expect(usageEmptyNote(4)).toEqual({ key: "fuEmptyFromCreated", params: { n: "4" } });
    expect(usageEmptyNote(0)).toEqual({ key: "fuEmpty" });
  });

  it("запасной водитель и «heute vorläufig» — только когда к месту", async () => {
    const { usageNotes } = await import("./sheet");
    const keys = (over: Partial<Parameters<typeof usageNotes>[0]>) => usageNotes({ ...base, ...over }).map((n) => n.key);
    expect(keys({ anyPlanE: true, planDriverFallback: 2 })).toEqual(["fuNotePlan", "fuNotePlanDriverFallback"]);
    expect(keys({ anyPlanE: false, planDriverFallback: 2 })).toEqual([]);
    expect(keys({ todayInMonth: true })).toEqual(["fuNoteTodayProvisional"]);
    expect(keys({ todayInMonth: true, empty: true })).toEqual([]);
    // Часть парка скрыта (заведена позже месяца) — примечание «с даты заведения» и на непустом листе.
    expect(keys({ hiddenFromCreated: 3 })).toEqual(["fuNoteFromCreated"]);
    expect(keys({ hiddenFromCreated: 3, empty: true })).toEqual([]);
  });

  it("«локация = текущая локация машины» — у любой локации фирмы с депо, «Основная» тоже (решение 6)", async () => {
    const { usageNotes } = await import("./sheet");
    const keys = (over: Partial<Parameters<typeof usageNotes>[0]>) => usageNotes({ ...base, ...over }).map((n) => n.key);
    expect(keys({ multiDepot: true })).toEqual(["fuNoteDepot"]);
    expect(keys({ multiDepot: false })).toEqual([]);
  });
});
