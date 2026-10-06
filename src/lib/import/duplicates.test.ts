import { describe, expect, it } from "vitest";
import { countUntouched, markDuplicates, type ExistingData } from "./duplicates";
import type { AnalyzeResult } from "./schema";

const existing: ExistingData = {
  vehicleRefs: new Set(["B-KW101"]),
  vehicleIdByRef: new Map([["B-KW101", "v1"]]),
  employeeRefs: new Set(["IONPOPESCU"]),
  employeeIdByRef: new Map([["IONPOPESCU", "e1"]]),
  fuelMonths: new Set(["v1:2026-06-01"]),
  leaveKeys: new Set(["e1:2026-07-20"]),
  damageKeys: new Set(["v1:ZGÂRIETURĂUȘĂ"]),
  cardNumbers: new Set(["708123456"]),
  recordIds: {
    employees: new Set(["e1"]),
    vehicles: new Set(["v1"]),
    cards: new Set(["c1"]),
  },
};

const base: AnalyzeResult = {
  confidence: 1,
  notes: "",
  vehicles: [],
  employees: [],
  cards: [],
  fuel: [],
  leaves: [],
  damages: [],
  inventory: [],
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
  it("flags fuel cards already in the register and repeats inside the file", () => {
    const r = markDuplicates(
      {
        ...base,
        cards: [
          { card_number: "708 123 456" }, // есть в базе
          { card_number: "708999000" }, // новая
          { card_number: "708 999 000" }, // повтор в том же файле
        ],
      },
      existing,
    );
    expect(r.cards.map((c) => Boolean(c.duplicate))).toEqual([true, false, true]);
  });

  it("marks a row that came back from our own export as an update, not a duplicate", () => {
    const r = markDuplicates(
      {
        ...base,
        vehicles: [
          { record_id: "v1", plate_number: "B-KW 101" }, // вернулась из выгрузки
          { plate_number: "B-KW 101" }, // та же машина, но без идентификатора
        ],
      },
      existing,
    );
    expect(r.vehicles[0]).toMatchObject({ update: true });
    expect(r.vehicles[0].duplicate).toBeUndefined();
    expect(r.vehicles[1]).toMatchObject({ duplicate: true });
  });

  it("does not trust an identifier that belongs to nobody here", () => {
    const r = markDuplicates(
      { ...base, employees: [{ record_id: "чужой", full_name: "Neu Mensch" }] },
      existing,
    );
    // Идентификатор из чужого файла отбрасываем — строка идёт как новая.
    expect(r.employees[0].record_id).toBeUndefined();
    expect(r.employees[0].update).toBeUndefined();
  });
});

describe("countUntouched", () => {
  it("counts records the returned file no longer mentions", () => {
    const counts = countUntouched(
      { ...base, employees: [{ record_id: "e1", full_name: "Mihai" }] },
      { ...existing, recordIds: { employees: new Set(["e1", "e2", "e3"]), vehicles: new Set(), cards: new Set() } },
    );
    // Две записи в файл не вернулись — их не удаляем, но человек должен знать.
    expect(counts.employees).toBe(2);
  });

  it("stays silent for a file that never came from an export", () => {
    const counts = countUntouched(
      { ...base, employees: [{ full_name: "Neu Mensch" }] },
      { ...existing, recordIds: { employees: new Set(["e1", "e2"]), vehicles: new Set(), cards: new Set() } },
    );
    // Обычный файл с новыми людьми — не повод пугать «пропавшими» строками.
    expect(counts.employees).toBeUndefined();
  });
});
