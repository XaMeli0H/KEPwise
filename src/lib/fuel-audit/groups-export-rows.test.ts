import { describe, expect, it } from "vitest";
import { boundWithin, groupSheet, vehicleSheet, type GroupExportStat, type GroupExportVehicle } from "./groups-export-rows";

const l = { t: (k: string) => k };

const vehicle = (o: Partial<GroupExportVehicle> = {}): GroupExportVehicle => ({
  id: "v1",
  fleetNumber: "2002",
  plateNumber: "B-DT 2002",
  make: "Mercedes-Benz",
  model: "Sprinter",
  vehicleTypeKey: "typeVan",
  routeKey: "empRouteViaDepot",
  product: "diesel",
  consumption: 12.4,
  estimated: false,
  odoDoubt: false,
  groupKey: "g1",
  driver: "rptWordDriver 1",
  ...o,
});

// Группа набралась (6 машин ≥ `group_min_size`), поэтому граница у неё есть: листы
// получают её уже с учётом порога (`boundWithin` применяется в `groups-export-server`).
const stats = new Map<string, GroupExportStat>([["g1", { size: 6, median: 11.2, bound: 13.5 }]]);

/** Группа меньше порога: медиана есть, границы нет — та же тишина, что у правила A11. */
const smallStats = new Map<string, GroupExportStat>([["g1", { size: 5, median: 11.2, bound: null }]]);

describe("boundWithin", () => {
  it("группа меньше порога границы не имеет: на квартилях Тьюки её не превысить", () => {
    expect(boundWithin({ size: 5, bound: 13.5 }, 6)).toBeNull();
    expect(boundWithin({ size: 2, bound: 13.5 }, 6)).toBeNull();
  });

  it("группа набралась — граница та же, что посчитало правило", () => {
    expect(boundWithin({ size: 6, bound: 13.5 }, 6)).toBe(13.5);
    expect(boundWithin({ size: 9, bound: null }, 6)).toBeNull();
  });

  it("группы нет вовсе — границы нет", () => {
    expect(boundWithin(undefined, 6)).toBeNull();
    expect(boundWithin(null, 6)).toBeNull();
  });
});

describe("groupSheet", () => {
  it("строка на группу: подпись словами, число машин, медиана и граница", () => {
    const s = groupSheet([vehicle(), vehicle({ id: "v2", fleetNumber: "2003" })], stats, l);
    expect(s.headers).toHaveLength(s.rows[0].length);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toEqual(["Mercedes-Benz Sprinter · typeVan · empRouteViaDepot · fuelDiesel", 2, 11.2, 13.5, "fuelPer100"]);
  });

  it("медианы ещё нет — пустая ячейка, а не ноль («расход нулевой»)", () => {
    const s = groupSheet([vehicle({ groupKey: "g2" })], new Map([["g2", { size: 1, median: null, bound: null }]]), l);
    expect(s.rows[0][2]).toBeNull();
    expect(s.rows[0][3]).toBeNull();
  });

  it("машина без сравнимой группы стоит отдельной строкой, а не в общей куче", () => {
    const s = groupSheet([vehicle(), vehicle({ id: "v9", groupKey: null })], stats, l);
    expect(s.rows).toHaveLength(2);
    expect(s.rows.map((r) => r[0])).toContain("fuelExportNoGroup");
  });

  it("группа из 5 машин: медиана есть, граница — пустая ячейка", () => {
    const s = groupSheet([vehicle()], smallStats, l);
    expect(s.rows[0][2]).toBe(11.2);
    expect(s.rows[0][3]).toBeNull();
  });

  it("электро считается в кВт·ч на 100 км", () => {
    const s = groupSheet([vehicle({ product: "electric", groupKey: "e1" })], new Map(), l);
    expect(s.rows[0][4]).toBe("fuelKwhPer100");
  });
});

describe("vehicleSheet", () => {
  it("строка на машину с расходом, водителем и группой", () => {
    const s = vehicleSheet([vehicle()], stats, l);
    expect(s.headers).toHaveLength(s.rows[0].length);
    // Госномер и номер в парке — разными колонками (07.10).
    expect(s.rows[0][1]).toBe("B-DT 2002");
    expect(s.rows[0][2]).toBe("2002");
    expect(s.rows[0][5]).toBe("rptWordDriver 1");
    expect(s.rows[0][6]).toBe(12.4);
  });

  it("выше границы группы — помечена; ниже — пустая ячейка, а не «нет»", () => {
    expect(vehicleSheet([vehicle({ consumption: 14 })], stats, l).rows[0][9]).toBe("yes");
    expect(vehicleSheet([vehicle({ consumption: 10 })], stats, l).rows[0][9]).toBe("");
  });

  it("группа из 5 машин — колонка «выше границы» молчит, как молчит аудит", () => {
    expect(vehicleSheet([vehicle({ consumption: 99 })], smallStats, l).rows[0][9]).toBe("");
  });

  it("сомнительный одометр в сравнение не идёт: расход посчитан по мусору", () => {
    const s = vehicleSheet([vehicle({ consumption: 99, odoDoubt: true })], stats, l);
    expect(s.rows[0][9]).toBe("");
    expect(s.rows[0][10]).toBe("yes");
  });

  it("расход по части периода помечен «≈» — как на экране", () => {
    expect(vehicleSheet([vehicle({ estimated: true })], stats, l).rows[0][8]).toBe("≈");
    expect(vehicleSheet([vehicle()], stats, l).rows[0][8]).toBe("");
  });

  it("считать не из чего — пустая ячейка расхода, и машина не «выше границы»", () => {
    const s = vehicleSheet([vehicle({ consumption: null })], stats, l);
    expect(s.rows[0][6]).toBeNull();
    expect(s.rows[0][9]).toBe("");
  });
});
