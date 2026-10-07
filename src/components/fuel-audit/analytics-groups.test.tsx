// Экран «Аналитика» и находка аудита не имеют права разойтись в числах: граница и
// красная пометка берутся у НАСТОЯЩЕЙ группы сравнения (`groupKeyOf`) и с тем же
// порогом `group_min_size`, что у правила A11. Эти проверки держат обещание шапки
// `analytics-groups.tsx`.
import { describe, expect, it } from "vitest";
import { analyticsGroupRows, realGroupStats } from "./analytics-groups";
import { buildGroups, groupKeyOf } from "@/lib/fuel-audit/groups";
import { boundWithin } from "@/lib/fuel-audit/groups-export-rows";
import { t } from "@/lib/i18n/messages";
import type { AnalyticsVehicle } from "@/lib/fuel-audit/analytics-query";
import type { VehicleType } from "@/types/database";

const ORG = "org-1";
const MIN = 6;

function vehicle(
  n: number,
  consumption: number | null,
  o: {
    make?: string;
    model?: string;
    vehicleType?: VehicleType;
    routeType?: "via_depot" | "direct_home" | null;
    odoDoubt?: boolean;
    driverName?: string | null;
  } = {},
): AnalyticsVehicle {
  const make = o.make ?? "Mercedes-Benz";
  const model = o.model ?? "Sprinter";
  const vehicleType = o.vehicleType ?? "van";
  const routeType = o.routeType === undefined ? "via_depot" : o.routeType;
  return {
    id: `v${n}`,
    fleetNumber: `200${n}`,
    plateNumber: `B-DT 200${n}`,
    driverName: o.driverName ?? null,
    make,
    model,
    vehicleType,
    product: "diesel",
    routeType,
    consumption,
    estimated: false,
    odoDoubt: o.odoDoubt ?? false,
    groupKey: groupKeyOf({ id: `v${n}`, make, model, vehicleType, locationId: ORG, routeType }, "diesel"),
    locationId: ORG,
    locationName: null,
  };
}

/** Машины одной группы с заданными расходами. */
const fleet = (consumptions: number[], o: Parameters<typeof vehicle>[2] = {}): AnalyticsVehicle[] =>
  consumptions.map((c, i) => vehicle(i + 1, c, o));

describe("realGroupStats — порог group_min_size", () => {
  it("группа из 5 машин границы НЕ имеет, хотя арифметика её считает", () => {
    const vehicles = fleet([10, 11, 12, 13, 20]);
    const key = vehicles[0].groupKey as string;
    // Сами квартили на пяти значениях число дают — молчит именно порог.
    expect(buildGroups(vehicles.map((v) => ({ vehicleId: v.id, key, consumption: v.consumption as number }))).get(key)
      ?.bound).not.toBeNull();

    const stat = realGroupStats(vehicles, MIN).get(key);
    expect(stat?.size).toBe(5);
    expect(stat?.bound).toBeNull();
    expect(stat?.median).toBe(12);
  });

  it("группа из 6 машин границу имеет", () => {
    const vehicles = fleet([10, 10, 10, 10, 10, 20]);
    const stat = realGroupStats(vehicles, MIN).get(vehicles[0].groupKey as string);
    expect(stat?.size).toBe(6);
    expect(stat?.bound).toBe(10);
  });

  it("сомнительный одометр в выборку не идёт: расход посчитан по мусору", () => {
    const vehicles = [...fleet([10, 10, 10, 10, 10, 20]), vehicle(9, 99, { odoDoubt: true })];
    const stat = realGroupStats(vehicles, MIN).get(vehicles[0].groupKey as string);
    expect(stat?.size).toBe(6);
  });
});

describe("analyticsGroupRows — полоса вкладки", () => {
  it("в группе из 5 машин нет ни границы, ни красной пометки", () => {
    const rows = analyticsGroupRows(fleet([10, 11, 12, 13, 20]), "model", "ru", MIN);
    expect(rows).toHaveLength(1);
    expect(rows[0].bound).toBeNull();
    expect(rows[0].vehicles.every((v) => !v.above)).toBe(true);
    expect(rows[0].vehicles.every((v) => v.bound === null)).toBe(true);
  });

  it("в группе из 6 машин граница есть, и прожорливая машина помечена", () => {
    const rows = analyticsGroupRows(fleet([10, 10, 10, 10, 10, 20]), "model", "ru", MIN);
    expect(rows[0].bound).toBe(10);
    const marked = rows[0].vehicles.filter((v) => v.above);
    expect(marked.map((v) => v.vehicle.consumption)).toEqual([20]);
    expect(marked[0].bound).toBe(10);
  });

  it("вкладка — не группа: семитонник не мерится границей фургонов", () => {
    const vans = fleet([10, 10, 10, 10, 10, 20]);
    const trucks = [
      vehicle(7, 24, { vehicleType: "truck_large" }),
      vehicle(8, 25, { vehicleType: "truck_large" }),
    ];
    const rows = analyticsGroupRows([...vans, ...trucks], "model", "ru", MIN);
    // Одна полоса «Mercedes-Benz Sprinter» — но две разные группы сравнения внутри.
    expect(rows).toHaveLength(1);
    // Полоса собрана не из одной группы — подписывать её границей нельзя.
    expect(rows[0].bound).toBeNull();
    const above = rows[0].vehicles.filter((v) => v.above).map((v) => v.vehicle.id);
    expect(above).toEqual(["v6"]);
    expect(rows[0].vehicles.find((v) => v.vehicle.id === "v8")?.bound).toBeNull();
  });

  it("машина без группы (нет марки) красной не становится", () => {
    const rows = analyticsGroupRows([...fleet([10, 10, 10, 10, 10, 10]), vehicle(9, 99, { make: "", model: "" })], "model", "ru", MIN);
    const noGroup = rows.find((r) => r.label === t("ru", "fuelExportNoGroup"));
    expect(noGroup).toBeDefined();
    expect(noGroup?.vehicles[0].above).toBe(false);
    // «Не задано» — слово поля «маршрут»: на вкладке «Модель» оно читалось бы неверно.
    expect(rows.map((r) => r.label)).not.toContain(t("ru", "empRouteNotSet"));
  });

  it("написание марки не рвёт полосу: «MB» и «Mercedes-Benz» — одна", () => {
    const rows = analyticsGroupRows(
      [vehicle(1, 10), vehicle(2, 11, { make: "MB" })],
      "model",
      "ru",
      MIN,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].vehicles).toHaveLength(2);
  });
});

describe("экран и выгрузка", () => {
  it("медиана и граница машины на экране совпадают с медианой и границей в файле", () => {
    const vehicles = [
      ...fleet([10, 10, 10, 10, 10, 20]),
      vehicle(7, 18, { vehicleType: "truck_large" }),
      vehicle(8, 19, { vehicleType: "truck_large" }),
      vehicle(9, 12, { routeType: null }),
    ];
    const screen = realGroupStats(vehicles, MIN);

    // Та же арифметика, что в `loadGroupsExport`: buildGroups по groupKey + порог.
    const exportStats = new Map(
      [...buildGroups(
        vehicles
          .filter((v) => v.groupKey && !v.odoDoubt && typeof v.consumption === "number" && v.consumption > 0)
          .map((v) => ({ vehicleId: v.id, key: v.groupKey as string, consumption: v.consumption as number })),
      )].map(([key, s]) => [key, { size: s.size, median: s.median, bound: boundWithin(s, MIN) }]),
    );

    for (const v of vehicles) {
      const key = v.groupKey as string;
      expect(screen.get(key)?.median).toBe(exportStats.get(key)?.median);
      expect(screen.get(key)?.bound).toBe(exportStats.get(key)?.bound);
    }
    // И эта же граница подписана у красной машины на экране.
    const rows = analyticsGroupRows(vehicles, "model", "ru", MIN);
    const marked = rows.flatMap((r) => r.vehicles).filter((v) => v.above);
    expect(marked).toHaveLength(1);
    expect(marked[0].bound).toBe(exportStats.get(marked[0].vehicle.groupKey as string)?.bound);
  });
});
