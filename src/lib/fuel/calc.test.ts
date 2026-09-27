import { describe, expect, it } from "vitest";
import {
  isUsableReading,
  kmDriven,
  litersPer100,
  consumptionTrend,
  theoreticalLiters,
  isOverConsumption,
} from "./calc";

describe("kmDriven", () => {
  it("returns the difference for a valid base", () => {
    expect(kmDriven(12000, 10000)).toBe(2000);
  });
  it("null when no previous reading (first month)", () => {
    expect(kmDriven(12000, null)).toBeNull();
  });
  it("null for non-positive distance (odometer not advanced / typo)", () => {
    expect(kmDriven(10000, 10000)).toBeNull();
    expect(kmDriven(9000, 10000)).toBeNull();
  });
  it("ноль в журнале — это отсутствие точки, а не отсчёт от нуля", () => {
    // Точка «0 км» приезжала из передачи авто с пустым полем (до 169). Считать от неё
    // значило бы объявить весь пробег машины километрами одного месяца.
    expect(kmDriven(143_644, 0)).toBeNull();
    expect(kmDriven(0, 143_644)).toBeNull();
    expect(kmDriven(143_644, -5)).toBeNull();
  });
});

describe("isUsableReading", () => {
  it("измерение — только положительное число", () => {
    expect(isUsableReading(1)).toBe(true);
    expect(isUsableReading(143_644)).toBe(true);
  });
  it("ноль, пусто и мусор — не измерение", () => {
    expect(isUsableReading(0)).toBe(false);
    expect(isUsableReading(-1)).toBe(false);
    expect(isUsableReading(null)).toBe(false);
    expect(isUsableReading(undefined)).toBe(false);
    expect(isUsableReading(Number.NaN)).toBe(false);
  });
});

describe("litersPer100", () => {
  it("computes l/100km", () => {
    expect(litersPer100(200, 2000)).toBe(10);
  });
  it("null when distance unknown or zero", () => {
    expect(litersPer100(200, null)).toBeNull();
    expect(litersPer100(200, 0)).toBeNull();
  });
});

describe("consumptionTrend", () => {
  it("up (🔴) when consumption increased", () => {
    expect(consumptionTrend(11, 10)).toEqual({ deltaPct: 10, direction: "up" });
  });
  it("down (🟢) when consumption decreased", () => {
    const t = consumptionTrend(9, 10);
    expect(t?.direction).toBe("down");
    expect(t?.deltaPct).toBeCloseTo(-10);
  });
  it("flat when equal", () => {
    expect(consumptionTrend(10, 10)).toEqual({ deltaPct: 0, direction: "flat" });
  });
  it("null when a value is missing (first month)", () => {
    expect(consumptionTrend(10, null)).toBeNull();
    expect(consumptionTrend(null, 10)).toBeNull();
  });
});

describe("theoreticalLiters", () => {
  it("computes theory from km and rated consumption", () => {
    expect(theoreticalLiters(2000, 10)).toBe(200);
  });
  it("null without km or consumption", () => {
    expect(theoreticalLiters(null, 10)).toBeNull();
    expect(theoreticalLiters(2000, null)).toBeNull();
    expect(theoreticalLiters(0, 10)).toBeNull();
  });
});

describe("isOverConsumption", () => {
  it("flags when actual exceeds theory by > threshold", () => {
    expect(isOverConsumption(221, 200, 10)).toBe(true); // +10.5%
  });
  it("does not flag within threshold", () => {
    expect(isOverConsumption(220, 200, 10)).toBe(false); // exactly +10%
    expect(isOverConsumption(210, 200, 10)).toBe(false);
  });
  it("false when theory is unknown", () => {
    expect(isOverConsumption(300, null)).toBe(false);
  });
});

import { summarizeFleetFuel } from "./calc";

describe("summarizeFleetFuel", () => {
  const rows = [
    { vehicleId: "v1", fleetNumber: "B-01", plateNumber: "P-01", lPer100: 10, anomaly: false },
    { vehicleId: "v2", fleetNumber: "B-02", plateNumber: "P-02", lPer100: 14, anomaly: true },
    { vehicleId: "v3", fleetNumber: "B-03", plateNumber: "P-03", lPer100: null, anomaly: false }, // electric / baseline
  ];
  it("averages only comparable vehicles", () => {
    const s = summarizeFleetFuel(rows);
    expect(s.tracked).toBe(2);
    expect(s.avgLPer100).toBe(12);
  });
  it("counts anomalies and finds best/worst", () => {
    const s = summarizeFleetFuel(rows);
    expect(s.anomalies).toBe(1);
    expect(s.worst).toEqual({ vehicleId: "v2", fleetNumber: "B-02", plateNumber: "P-02", lPer100: 14 });
    expect(s.best).toEqual({ vehicleId: "v1", fleetNumber: "B-01", plateNumber: "P-01", lPer100: 10 });
  });
  it("handles empty fleet", () => {
    const s = summarizeFleetFuel([]);
    expect(s).toEqual({ tracked: 0, anomalies: 0, avgLPer100: null, worst: null, best: null });
  });
});

import { summarizeFleetFuelByEnergy } from "./calc";

describe("summarizeFleetFuelByEnergy — литры и кВт·ч не усредняются вместе (ночной аудит 27.09, M2)", () => {
  const rows = [
    { vehicleId: "d1", fleetNumber: "1", plateNumber: "D-1", lPer100: 11, anomaly: false, electric: false },
    { vehicleId: "d2", fleetNumber: "2", plateNumber: "D-2", lPer100: 13, anomaly: true, electric: false },
    { vehicleId: "e1", fleetNumber: "3", plateNumber: "E-1", lPer100: 22, anomaly: false, electric: true },
  ];
  it("среднее и «худшая» — внутри своей группы", () => {
    const s = summarizeFleetFuelByEnergy(rows);
    expect(s.liquid.avgLPer100).toBe(12);
    expect(s.liquid.worst?.vehicleId).toBe("d2");
    // Электромашина с 22 кВт·ч больше не «худшая по литрам».
    expect(s.electric.worst?.vehicleId).toBe("e1");
    expect(s.electric.avgLPer100).toBe(22);
  });
  it("аномалии считаются в каждой группе", () => {
    const s = summarizeFleetFuelByEnergy(rows);
    expect(s.liquid.anomalies + s.electric.anomalies).toBe(1);
  });
});
