import { describe, expect, it } from "vitest";
import { buildDailyCsv, canGoForward, fleetTotals, knownLiters, matchesQuery, parseDaily, periodDays, periodRange, shiftAnchor, vehicleTotals } from "./kepgeo-daily";

describe("периоды по календарю фирмы", () => {
  const today = "2026-09-30"; // среда
  it("день, неделя пн–вс, месяц целиком; конец — не позже сегодня", () => {
    expect(periodRange("day", today, today)).toEqual({ since: "2026-09-30", until: "2026-09-30" });
    expect(periodRange("week", today, today)).toEqual({ since: "2026-09-28", until: "2026-09-30" });
    expect(periodRange("week", "2026-09-21", today)).toEqual({ since: "2026-09-21", until: "2026-09-27" });
    expect(periodRange("month", today, today)).toEqual({ since: "2026-09-01", until: "2026-09-30" });
    expect(periodRange("month", "2026-02-10", today)).toEqual({ since: "2026-02-01", until: "2026-02-28" });
  });

  it("‹ › листают, вперёд не дальше сегодня", () => {
    expect(shiftAnchor("week", "2026-09-30", -1, "2026-09-30")).toBe("2026-09-23");
    expect(shiftAnchor("month", "2026-01-15", -1, "2026-09-30")).toBe("2025-12-01");
    expect(shiftAnchor("day", "2026-09-30", 1, "2026-09-30")).toBe("2026-09-30");
    expect(canGoForward("week", "2026-09-30", "2026-09-30")).toBe(false);
    expect(canGoForward("week", "2026-09-23", "2026-09-30")).toBe(true);
  });

  it("длина периода", () => {
    expect(periodDays("2026-09-01", "2026-09-30")).toBe(30);
    expect(periodDays("2026-09-30", "2026-09-01")).toBeNull();
  });
});

describe("литры: «нет данных» ≠ 0 (баг владельца 30.09)", () => {
  it("0 л на десятках км, минус (заправка) и null — не знаем; 0 л на 0 км — простой", () => {
    expect(knownLiters(120, 0)).toBeNull();
    expect(knownLiters(120, -30)).toBeNull();
    expect(knownLiters(120, null)).toBeNull();
    expect(knownLiters(0, 0)).toBe(0);
    expect(knownLiters(2, 0)).toBe(0);
    expect(knownLiters(120, 14.2)).toBe(14.2);
  });
});

describe("разбор и итоги", () => {
  const body = {
    days: [
      { vehicleId: "veh_1", day: "2026-09-27", distanceKm: 180, spentFuelLiters: 0 },
      { vehicleId: "veh_1", day: "2026-09-28", distanceKm: 200, spentFuelLiters: 24 },
      { vehicleId: "veh_1", day: "2026-09-29", distanceKm: 100, spentFuelLiters: 16 },
      { vehicleId: "veh_2", day: "2026-09-28", distanceKm: 0, spentFuelLiters: 0 },
      { vehicleId: "veh_2", day: "2026-09-29", distanceKm: 50, spentFuelLiters: 5 },
      { vehicleId: "veh_2", day: "2026-09-29", distanceKm: 50, spentFuelLiters: 5 },
      { vehicleId: "", day: "2026-09-29" },
      { vehicleId: "veh_3", day: "29.09" },
    ],
    clamped: { veh_2: "2026-09-28T00:00:00Z" },
  };

  it("строки по машине и дню, повтор складывается, мусор отброшен", () => {
    const { rows, clamped } = parseDaily(body);
    expect(rows).toHaveLength(5);
    expect(rows.find((r) => r.vehicleId === "veh_2" && r.day === "2026-09-29")).toEqual({ vehicleId: "veh_2", day: "2026-09-29", distanceKm: 100, liters: 10 });
    expect(rows.find((r) => r.day === "2026-09-27")!.liters).toBeNull();
    expect(clamped).toEqual({ veh_2: "2026-09-28T00:00:00Z" });
  });

  it("итоги: литры только известные, л/100 только по дням с литрами, неполные дни посчитаны", () => {
    const list = vehicleTotals(parseDaily(body).rows);
    expect(list.map((v) => v.vehicleId)).toEqual(["veh_1", "veh_2"]);
    const [v1, v2] = list;
    expect(v1).toMatchObject({ km: 480, liters: 40, knownDays: 2, unknownDays: 1 });
    expect(v1.per100).toBeCloseTo((40 / 300) * 100);
    expect(v2).toMatchObject({ km: 100, liters: 10, unknownDays: 0, per100: 10 });
    const f = fleetTotals(list);
    expect(f).toMatchObject({ km: 580, liters: 50, knownDays: 3, unknownDays: 1 });
    expect(f.per100).toBeCloseTo((50 / 400) * 100);
  });

  it("итог без единого дня с литрами — null («нет данных»), не 0 (QA 30.09)", () => {
    const rows = [
      { vehicleId: "veh_9", day: "2026-09-20", distanceKm: 150, liters: null },
      { vehicleId: "veh_9", day: "2026-09-21", distanceKm: 0, liters: 0 },
      { vehicleId: "veh_8", day: "2026-09-21", distanceKm: 0, liters: 0 },
    ];
    const list = vehicleTotals(rows);
    expect(list.find((v) => v.vehicleId === "veh_9")).toMatchObject({ liters: null, knownDays: 0, unknownDays: 1 });
    // Только простой — 0 л честный.
    expect(list.find((v) => v.vehicleId === "veh_8")).toMatchObject({ liters: 0, knownDays: 0, unknownDays: 0 });
    expect(fleetTotals(list)).toMatchObject({ km: 150, liters: null, knownDays: 0, unknownDays: 1, per100: null });
    // Один известный день у другой машины — итог парка уже число, но неполный.
    const mixed = vehicleTotals([...rows, { vehicleId: "veh_7", day: "2026-09-21", distanceKm: 100, liters: 11 }]);
    expect(fleetTotals(mixed)).toMatchObject({ liters: 11, knownDays: 1, unknownDays: 1 });
  });

  it("CSV «машина × день» с «нет данных» словом", () => {
    const list = vehicleTotals(parseDaily(body).rows);
    const csv = buildDailyCsv(
      list,
      { vehicle: "Fahrzeug", driver: "Fahrer", date: "Datum", km: "km", fuel: "l", per100: "l/100", noData: "keine Daten" },
      (id) => (id === "veh_1" ? "B-KW 1" : "B-KW 2"),
      () => "Ion",
      (n, d) => n.toFixed(d).replace(".", ","),
      "de",
    );
    const lines = csv.replace("﻿", "").trim().split("\r\n");
    expect(lines[0]).toBe("Fahrzeug;Fahrer;Datum;km;l;l/100");
    expect(lines[1]).toBe("B-KW 1;Ion;27.09.2026;180,0;keine Daten;");
    expect(lines[2]).toBe("B-KW 1;Ion;28.09.2026;200,0;24,0;12,0");
  });
});

describe("поиск сверху", () => {
  it("номер без пробелов и дефисов, водитель, без регистра", () => {
    expect(matchesQuery("bkw1", "B-KW 1", null)).toBe(true);
    expect(matchesQuery("popes", "B-KW 1", "Ion Popescu")).toBe(true);
    expect(matchesQuery("nowak", "B-KW 1", "Ion Popescu")).toBe(false);
    expect(matchesQuery("  ", "B-KW 1", null)).toBe(true);
  });
});
