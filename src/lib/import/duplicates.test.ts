import { describe, expect, it } from "vitest";
import { markDuplicates, type ExistingData } from "./duplicates";
import type { AnalyzeResult } from "./schema";

const existing: ExistingData = {
  vehicleRefs: new Set(["B-KW101"]),
  vehicleIdByRef: new Map([["B-KW101", "v1"]]),
  employeeRefs: new Set(["IONPOPESCU"]),
  employeeIdByRef: new Map([["IONPOPESCU", "e1"]]),
  fuelMonths: new Set(["v1:2026-06-01"]),
  leaveKeys: new Set(["e1:2026-07-20"]),
  damageKeys: new Set(["v1:ZGÂRIETURĂUȘĂ"]),
};

const base: AnalyzeResult = {
  confidence: 1,
  notes: "",
  vehicles: [],
  employees: [],
  fuel: [],
  leaves: [],
  damages: [],
};

describe("markDuplicates", () => {
  it("flags existing vehicles (by plate/fleet, case/space-insensitive) and in-batch repeats", () => {
    const r = markDuplicates(
      {
        ...base,
        vehicles: [
          { plate_number: "B-KW 101" }, // есть в базе
          { plate_number: "B-KW 999" }, // новая
          { plate_number: "b-kw999" }, // повтор в том же файле
        ],
      },
      existing,
    );
    expect(r.vehicles.map((v) => Boolean(v.duplicate))).toEqual([true, false, true]);
  });

  it("flags existing employees, fuel months and leaves", () => {
    const r = markDuplicates(
      {
        ...base,
        employees: [{ full_name: "Ion Popescu" }, { full_name: "Nou Angajat" }],
        fuel: [
          { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 10 },
          { vehicle_ref: "B-KW101", period_month: "2026-07", liters: 10 },
        ],
        leaves: [
          { employee_ref: "Ion Popescu", starts_on: "2026-07-20", ends_on: "2026-07-31" },
          { employee_ref: "Ion Popescu", starts_on: "2026-09-01", ends_on: "2026-09-10" },
        ],
      },
      existing,
    );
    expect(r.employees.map((v) => Boolean(v.duplicate))).toEqual([true, false]);
    expect(r.fuel.map((v) => Boolean(v.duplicate))).toEqual([true, false]);
    expect(r.leaves.map((v) => Boolean(v.duplicate))).toEqual([true, false]);
  });

  it("flags damages by vehicle + normalized description", () => {
    const r = markDuplicates(
      {
        ...base,
        damages: [
          { vehicle_ref: "B-KW101", description: "Zgârietură ușă" },
          { vehicle_ref: "B-KW101", description: "Altă daună" },
        ],
      },
      existing,
    );
    expect(r.damages.map((v) => Boolean(v.duplicate))).toEqual([true, false]);
  });

  it("leaves rows without refs untouched", () => {
    const r = markDuplicates({ ...base, vehicles: [{ make: "MB" }] }, existing);
    expect(r.vehicles[0].duplicate).toBeUndefined();
  });
});
