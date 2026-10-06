import { describe, expect, it } from "vitest";
import { fuelVehicleHref, isVehicleHere } from "./vehicle-link";

// Решение владельца 2 (06.10): переход из топлива в машину одного депо, потом другого —
// без отказов и подмены локации. Автопарк открывается только там, где он точно пустит.
describe("куда ведёт машина с экрана топлива", () => {
  const base = { vehicleId: "v1", vehicleOrgId: "depot-a", hereOrgId: "depot-a", canOpenFleet: true };

  it("своя локация и право автопарка — карточка автопарка", () => {
    expect(fuelVehicleHref(base)).toBe("/fleet/v1");
  });

  it("машина другой локации — топливная карточка, даже с правом автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: "depot-b" })).toBe("/fuel/v1");
  });

  it("своя локация без права «Автопарк»/«Мастерская» — топливная карточка", () => {
    expect(fuelVehicleHref({ ...base, canOpenFleet: false })).toBe("/fuel/v1");
  });

  it("локация машины неизвестна — топливная карточка, а не отказ автопарка", () => {
    expect(fuelVehicleHref({ ...base, vehicleOrgId: null })).toBe("/fuel/v1");
  });

  it("id экранируется: адрес не собирается из мусора", () => {
    expect(fuelVehicleHref({ ...base, vehicleId: "a/b", canOpenFleet: false })).toBe("/fuel/a%2Fb");
  });

  it("месяц и пробег — только в локации машины", () => {
    expect(isVehicleHere("depot-a", "depot-a")).toBe(true);
    expect(isVehicleHere("depot-b", "depot-a")).toBe(false);
    expect(isVehicleHere(null, "depot-a")).toBe(false);
  });
});
