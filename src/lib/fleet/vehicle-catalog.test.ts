import { describe, it, expect } from "vitest";
import {
  VEHICLE_CATALOG,
  listMakes,
  findMake,
  modelsForMake,
  findModel,
  generationsFor,
  generationLabel,
} from "./vehicle-catalog";

describe("vehicle catalog", () => {
  it("lists every make in the catalog", () => {
    const makes = listMakes();
    expect(makes).toContain("Mercedes-Benz");
    expect(makes).toContain("Volkswagen");
    expect(makes.length).toBe(VEHICLE_CATALOG.length);
  });

  it("returns models for a known make and empty for an unknown one", () => {
    expect(modelsForMake("Mercedes-Benz").map((m) => m.name)).toContain("Sprinter");
    expect(modelsForMake("DoesNotExist")).toEqual([]);
  });

  it("resolves a model and its default fuel type", () => {
    expect(findModel("Mercedes-Benz", "eSprinter")?.fuel).toBe("electric");
    expect(findModel("Mercedes-Benz", "Sprinter")?.fuel).toBe("diesel");
    expect(findModel("Mercedes-Benz", "Ghost")).toBeUndefined();
  });

  it("returns generations with valid year ranges", () => {
    const gens = generationsFor("Mercedes-Benz", "Sprinter");
    expect(gens.length).toBeGreaterThan(0);
    for (const g of gens) {
      expect(g.from).toBeGreaterThan(1990);
      if (g.to !== null) expect(g.to).toBeGreaterThanOrEqual(g.from);
    }
    expect(generationsFor("Nope", "Nope")).toEqual([]);
  });

  it("formats generation labels locale-neutrally", () => {
    expect(generationLabel({ code: "W907", from: 2018, to: null })).toBe("W907 · 2018–…");
    expect(generationLabel({ from: 2014, to: 2021 })).toBe("2014–2021");
  });

  it("findMake resolves known makes and rejects unknown", () => {
    expect(findMake("Ford")?.models.length).toBeGreaterThan(0);
    expect(findMake("Tesla")).toBeUndefined();
  });

  it("every model has a valid fuel type and at least one generation", () => {
    for (const make of VEHICLE_CATALOG) {
      expect(make.models.length).toBeGreaterThan(0);
      for (const model of make.models) {
        expect(model.generations.length).toBeGreaterThan(0);
        expect(["diesel", "petrol", "electric"]).toContain(model.fuel);
      }
    }
  });
});
