import { describe, expect, it } from "vitest";
import { PDF_UNBROKEN_ROWS } from "@/lib/export/pdf-table";
import type { VehicleHandoverEvent } from "./handover-journal";
import { buildHandoverExport, type HandoverExportData, type HandoverExportLabels } from "./handover-export";

// Подписи — «ключ» либо «ключ|параметры»: проверяем, ЧТО строится, а не перевод.
const labels: HandoverExportLabels = {
  t: (k) => k,
  tf: (k, p) => `${k}|${Object.values(p).join(",")}`,
  day: (iso) => `D(${iso})`,
  time: (iso) => `T(${iso.slice(11, 16)})`,
  dayOf: (iso) => iso.slice(0, 10),
  km: (n) => `K${n}`,
  dateTime: (iso) => `DT(${iso})`,
  generatedAt: "2026-11-12T13:00:00Z",
};

let seq = 0;
const ev = (p: Partial<VehicleHandoverEvent> & { vehicleId: string; at: string }): VehicleHandoverEvent => ({
  id: `e${++seq}`,
  kind: "issued",
  day: p.at.slice(0, 10),
  employeeId: "emp1",
  odometerKm: 1000,
  reason: "reassignment",
  reasonNote: "",
  note: "",
  recordedBy: "u1",
  ...p,
});

const data = (events: VehicleHandoverEvent[], over: Partial<HandoverExportData> = {}): HandoverExportData => ({
  events,
  vehicles: new Map([
    ["vA", "B-AA 1"],
    ["vB", "A-ZZ 9"],
    ["vC", "B-AA 1"],
  ]),
  archived: new Set(),
  employees: new Map([["emp1", "Anna"], ["emp2", "Boris"]]),
  authors: new Map([["u1", "Chef"]]),
  odometerFixes: new Map(),
  starts: new Map(),
  ...over,
});

describe("buildHandoverExport: порядок блоков и строк", () => {
  it("блоки — по госномеру, при равенстве по id машины; строки внутри — по моменту подписания", () => {
    const out = buildHandoverExport(
      data([
        ev({ vehicleId: "vA", at: "2026-11-03T10:00:00Z", id: "x2" }),
        ev({ vehicleId: "vC", at: "2026-11-01T10:00:00Z", id: "x3" }),
        ev({ vehicleId: "vB", at: "2026-11-02T10:00:00Z", id: "x4" }),
        ev({ vehicleId: "vA", at: "2026-11-01T09:00:00Z", id: "x1" }),
      ]),
      labels,
    );
    // A-ZZ 9 раньше B-AA 1; из двух B-AA 1 первой идёт vA (id меньше).
    expect(out.groups.map((g) => g.title)).toEqual(["A-ZZ 9", "B-AA 1", "B-AA 1"]);
    expect(out.groups[1].rows.map((r) => String(r[0]))).toEqual(["D(2026-11-01) T(09:00)", "D(2026-11-03) T(10:00)"]);
    expect(out.groups[2].rows).toHaveLength(1);
    // Excel: те же строки в том же порядке, госномер — первой колонкой.
    expect(out.excelRows.map((r) => [r[0], r[1]])).toEqual([
      ["A-ZZ 9", "2026-11-02"],
      ["B-AA 1", "2026-11-01"],
      ["B-AA 1", "2026-11-03"],
      ["B-AA 1", "2026-11-01"],
    ]);
  });

  it("архивная машина — с пометкой в заголовке блока и в Excel", () => {
    const out = buildHandoverExport(data([ev({ vehicleId: "vA", at: "2026-11-01T09:00:00Z" })], { archived: new Set(["vA"]) }), labels);
    expect(out.groups[0].title).toBe("vhExpArchived|B-AA 1");
    expect(out.excelRows[0][0]).toBe("vhExpArchived|B-AA 1");
  });
});

describe("buildHandoverExport: длинный блок", () => {
  it("делится на куски по PDF_UNBROKEN_ROWS; «продолжение» в заголовке, итог и «на начало» только у первого", () => {
    const n = PDF_UNBROKEN_ROWS * 2 + 3;
    const events = Array.from({ length: n }, (_, i) =>
      ev({ vehicleId: "vB", at: `2026-11-01T${String(i % 24).padStart(2, "0")}:00:00Z`, id: `l${String(i).padStart(3, "0")}`, day: "2026-11-01" }),
    );
    const out = buildHandoverExport(data(events, { starts: new Map([["vB", { kind: "depot" }]]) }), labels);
    expect(out.groups.map((g) => g.rows.length)).toEqual([PDF_UNBROKEN_ROWS, PDF_UNBROKEN_ROWS, 3]);
    expect(out.groups.map((g) => g.title)).toEqual(["A-ZZ 9", "vhExpContinued|A-ZZ 9", "vhExpContinued|A-ZZ 9"]);
    expect(out.groups[0].summary).toContain("vhExpBlockSummary|" + n + ",0");
    expect(out.groups[0].summary).toContain("vhExpStartDepot");
    expect(out.groups[1].summary).toBeUndefined();
    expect(out.groups[2].summary).toBeUndefined();
    expect(out.excelRows).toHaveLength(n);
  });
});

describe("buildHandoverExport: колонки", () => {
  it("событие — со стороны водителя; причина по правилу экрана; автор и примечание", () => {
    const out = buildHandoverExport(
      data([
        ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z", kind: "issued", reason: "reassignment" }),
        ev({ vehicleId: "vB", at: "2026-11-01T09:00:00Z", kind: "returned", reason: "breakdown", note: "Kratzer" }),
        ev({ vehicleId: "vB", at: "2026-11-01T10:00:00Z", kind: "issued", reason: "other", reasonNote: "  Eigener Text " }),
      ]),
      labels,
    );
    const rows = out.groups[0].rows;
    expect(rows.map((r) => r[1])).toEqual(["vhExpIssued", "vhExpReturned", "vhExpIssued"]);
    expect(rows.map((r) => r[4])).toEqual(["", "replaceReasonBreakdown", "Eigener Text"]);
    expect(rows[1][5]).toBe("Chef");
    expect(rows[1][6]).toBe("Kratzer");
    expect(out.headers).toEqual(["vhExpColSigned", "fcRptColEvent", "vhExpColDriver", "vhExpColKm", "vhExpColReason", "fcRptColRecordedBy", "fcRptColNote"]);
  });

  it("исправленный пробег: в PDF «12 → 21», в Excel — числом акта и отдельной числовой колонкой", () => {
    const fixed = ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z", odometerKm: 12345, id: "f1" });
    const plain = ev({ vehicleId: "vB", at: "2026-11-01T09:00:00Z", odometerKm: 12400, id: "f2" });
    const out = buildHandoverExport(
      data([fixed, plain], { odometerFixes: new Map([["f1", { correctKm: 12354 }], ["f2", { correctKm: null }]]) }),
      labels,
    );
    expect(out.groups[0].rows.map((r) => r[3])).toEqual(["K12345 → K12354", "K12400"]);
    const iKm = out.excelHeaders.indexOf("vhExpColKm");
    expect(out.excelRows.map((r) => [r[iKm], r[iKm + 1]])).toEqual([
      [12345, 12354],
      [12400, null],
    ]);
  });

  it("Excel: дата акта — ISO-строка в колонке дат, время — отдельной колонкой", () => {
    const out = buildHandoverExport(data([ev({ vehicleId: "vB", at: "2026-11-01T08:15:00Z" })]), labels);
    expect(out.excelHeaders.slice(0, 3)).toEqual(["plateNumber", "vhExpColSigned", "vhExpColTime"]);
    expect(out.dateColumns).toEqual([1]);
    expect(out.excelRows[0].slice(0, 3)).toEqual(["A-ZZ 9", "2026-11-01", "T(08:15)"]);
  });

  it("имя не прочиталось (id есть, имени нет) — свой текст; нет id — пусто", () => {
    const out = buildHandoverExport(
      data([ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z", employeeId: "ghost" }), ev({ vehicleId: "vB", at: "2026-11-01T09:00:00Z", employeeId: null })]),
      labels,
    );
    expect(out.groups[0].rows.map((r) => r[2])).toEqual(["vhExpNameUnavailable", ""]);
  });
});

describe("buildHandoverExport: на начало периода", () => {
  it("три исхода: водитель, депо, нет данных (и отсутствие записи тоже «нет данных»)", () => {
    const events = [
      ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z" }),
      ev({ vehicleId: "vA", at: "2026-11-01T08:00:00Z" }),
      ev({ vehicleId: "vC", at: "2026-11-01T08:00:00Z" }),
    ];
    const out = buildHandoverExport(
      data(events, {
        starts: new Map([
          ["vB", { kind: "driver", employeeId: "emp2" }],
          ["vA", { kind: "depot" }],
          ["vC", { kind: "unknown" }],
        ]),
      }),
      labels,
    );
    const byTitle = out.groups.map((g) => g.summary ?? "");
    expect(byTitle[0]).toContain("vhExpStartDriver|Boris");
    expect(byTitle[1]).toContain("vhExpStartDepot");
    expect(byTitle[2]).toContain("vhExpStartUnknown");
    expect(out.startRows).toEqual([
      ["A-ZZ 9", "Boris"],
      ["B-AA 1", "replaceReturnToBase"],
      ["B-AA 1", "vhExpHolderUnknown"],
    ]);
    const none = buildHandoverExport(data([ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z" })]), labels);
    expect(none.groups[0].summary).toContain("vhExpStartUnknown");
  });

  it("держатель без читаемого имени — «имя недоступно»", () => {
    const out = buildHandoverExport(
      data([ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z" })], { starts: new Map([["vB", { kind: "driver", employeeId: "ghost" }]]) }),
      labels,
    );
    expect(out.groups[0].summary).toContain("vhExpStartDriver|vhExpNameUnavailable");
    expect(out.startRows[0][1]).toBe("vhExpNameUnavailable");
  });
});

describe("buildHandoverExport: итог, пояснения, пустой период", () => {
  it("итог — те же четыре числа, что на экране; пояснения: итог, легенда, «Stand»", () => {
    const out = buildHandoverExport(
      data([
        ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z", kind: "issued", employeeId: "emp1" }),
        ev({ vehicleId: "vB", at: "2026-11-01T09:00:00Z", kind: "returned", employeeId: "emp1" }),
        ev({ vehicleId: "vA", at: "2026-11-01T10:00:00Z", kind: "issued", employeeId: "emp2" }),
      ]),
      labels,
    );
    expect(out.summary).toBe("vhExpSummary|2,1,2,2");
    expect(out.notes).toEqual(["vhExpSummary|2,1,2,2", "vhExpLegend", "invProtoAsOf|DT(2026-11-12T13:00:00Z)"]);
    expect(out.empty).toBe(false);
    expect(out.rowCount).toBe(3);
  });

  it("пустой период: нет блоков и строк, пояснения остаются", () => {
    const out = buildHandoverExport(data([]), labels);
    expect(out.empty).toBe(true);
    expect(out.groups).toEqual([]);
    expect(out.excelRows).toEqual([]);
    expect(out.startRows).toEqual([]);
    expect(out.rowCount).toBe(0);
    expect(out.notes).toHaveLength(3);
  });
});

describe("buildHandoverExport: машины без передач", () => {
  const idle = [
    { vehicleId: "z2", plate: "B-ZZ 2", archived: false, employeeId: "emp1" },
    { vehicleId: "z1", plate: "A-AA 1", archived: true, employeeId: null },
    { vehicleId: "z3", plate: "B-ZZ 2", archived: false, employeeId: "ghost" },
  ];

  it("порядок — госномер, затем id; архивная с пометкой; без водителя — депо; нечитаемое имя — своим текстом", () => {
    const out = buildHandoverExport(data([ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z" })], { idle }), labels);
    expect(out.idleRows).toEqual([
      ["vhExpArchived|A-AA 1", "replaceReturnToBase"],
      ["B-ZZ 2", "Anna"],
      ["B-ZZ 2", "vhExpNameUnavailable"],
    ]);
    expect(out.idleHeaders).toEqual(["plateNumber", "vhExpColPeriodDriver"]);
    expect(out.idleSheetName).toBe("vhExpSheetNone");
    expect(out.handoversSheetName).toBe("vhExpSheetHandovers");
  });

  it("все машины были в передачах — списка нет; пустой период — список остаётся, строка «передач не было» за вызывающим", () => {
    expect(buildHandoverExport(data([ev({ vehicleId: "vB", at: "2026-11-01T08:00:00Z" })]), labels).idleRows).toEqual([]);
    const empty = buildHandoverExport(data([], { idle }), labels);
    expect(empty.empty).toBe(true);
    expect(empty.idleRows).toHaveLength(3);
  });
});
