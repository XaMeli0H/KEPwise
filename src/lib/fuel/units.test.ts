import { describe, it, expect } from "vitest";
import { fuelUnitKeys, isElectric } from "./units";

describe("fuelUnitKeys", () => {
  it("uses kWh keys for electric vehicles", () => {
    expect(fuelUnitKeys("electric")).toEqual({
      quantity: "fuelKwh",
      per100: "fuelKwhPer100",
      unit: "fuelKwh",
    });
  });

  it("uses litre keys for diesel and petrol", () => {
    expect(fuelUnitKeys("diesel")).toEqual({
      quantity: "fuelLiters",
      per100: "fuelPer100",
      unit: "fuelLitersUnit",
    });
    expect(fuelUnitKeys("petrol")).toEqual({
      quantity: "fuelLiters",
      per100: "fuelPer100",
      unit: "fuelLitersUnit",
    });
  });

  it("defaults to litres when the fuel type is missing", () => {
    expect(fuelUnitKeys(null).quantity).toBe("fuelLiters");
    expect(fuelUnitKeys(undefined).per100).toBe("fuelPer100");
  });
});

describe("isElectric", () => {
  it("is true only for electric", () => {
    expect(isElectric("electric")).toBe(true);
    expect(isElectric("diesel")).toBe(false);
    expect(isElectric(null)).toBe(false);
  });
});
