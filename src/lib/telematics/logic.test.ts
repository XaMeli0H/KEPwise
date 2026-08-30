import { describe, expect, it } from "vitest";
import { MAX_FORWARD_JUMP_KM, computeOdometerUpdates, metersToKm } from "./logic";

const vehicles = [
  { id: "v1", currentOdometer: 50_000 },
  { id: "v2", currentOdometer: 80_000 },
  { id: "v3", currentOdometer: 0 },
];
const mapping = [
  { vehicleId: "v1", externalId: "u1" },
  { vehicleId: "v2", externalId: "u2" },
  { vehicleId: "v3", externalId: "u3" },
];

describe("computeOdometerUpdates", () => {
  it("пишет только выросшие пробеги и округляет", () => {
    const readings = new Map([
      ["u1", 50_123.6],
      ["u2", 79_000], // меньше текущего — пропуск
    ]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([
      { vehicleId: "v1", odometer: 50_124 },
    ]);
  });

  it("пропускает машины без маппинга и без показаний", () => {
    const readings = new Map([["unknown", 99_999]]);
    expect(computeOdometerUpdates(vehicles, [], readings)).toEqual([]);
    expect(computeOdometerUpdates(vehicles, mapping, new Map())).toEqual([]);
  });

  it("отсекает мусор: NaN, ноль, отрицательные, гигантский скачок", () => {
    const readings = new Map([
      ["u1", Number.NaN],
      ["u2", 80_000 + MAX_FORWARD_JUMP_KM + 1], // перепутанный юнит
      ["u3", -5],
    ]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([]);
  });

  it("для машины с нулевым одометром скачок разрешён (первичное заполнение)", () => {
    const readings = new Map([["u3", 154_320]]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([
      { vehicleId: "v3", odometer: 154_320 },
    ]);
  });
});

describe("metersToKm", () => {
  it("переводит метры в километры", () => {
    expect(metersToKm(123_456_000)).toBe(123_456);
  });
});
