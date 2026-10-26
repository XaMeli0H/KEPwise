import { describe, expect, it } from "vitest";
import { countUntouched, markDuplicates, type ExistingData } from "./duplicates";
import type { AnalyzeResult } from "./schema";

const existing: ExistingData = {
  vehicleRefs: new Set(["B-KW101"]),
  vehicleIdByRef: new Map([["B-KW101", "v1"]]),
  employeeRefs: new Set(["IONPOPESCU"]),
  employeeIdByRef: new Map([["IONPOPESCU", "e1"]]),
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
  leaves: [],
  damages: [],
  inventory: [],
  fines: [],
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

  it("flags existing employees and leaves", () => {
    const r = markDuplicates(
      {
        ...base,
        employees: [{ full_name: "Ion Popescu" }, { full_name: "Nou Angajat" }],
        leaves: [
          { employee_ref: "Ion Popescu", starts_on: "2026-07-20", ends_on: "2026-07-31" },
          { employee_ref: "Ion Popescu", starts_on: "2026-09-01", ends_on: "2026-09-10" },
        ],
      },
      existing,
    );
    expect(r.employees.map((v) => Boolean(v.duplicate))).toEqual([true, false]);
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

describe("markDuplicates — existing employee cards (17.10)", () => {
  const withCards: ExistingData = {
    ...existing,
    employeeCards: [
      { id: "e1", full_name: "Ion Popescu", employee_code: null, archived_at: null, user_id: null, email: "ion@x.de", phone: null },
      { id: "e2", full_name: "Ana Pop", employee_code: null, archived_at: null, user_id: null },
      { id: "e3", full_name: "Ana Pop", employee_code: null, archived_at: null, user_id: null },
      { id: "e4", full_name: "Old Driver", employee_code: null, archived_at: "2026-01-01", user_id: null },
      { id: "e5", full_name: "Mara Ionescu", employee_code: "22", archived_at: null, user_id: null },
    ],
  };

  it("turns a matching row into a fill of the card's empty fields instead of a duplicate", () => {
    const r = markDuplicates(
      {
        ...base,
        employees: [
          { full_name: "Popescu Ion", phone: "+40 1", email: "other@x.de" },
          { full_name: "Ion Popescu", phone: "+40 2" }, // повтор в файле
          { full_name: "Ion Popescu", email: "z@x.de" }, // почта уже есть — нечего
        ],
      },
      withCards,
    );
    expect(r.employees[0]).toMatchObject({ fill_fields: ["phone"], fill_name: "Ion Popescu", fill_kept: ["email"] });
    expect(r.employees[0].duplicate).toBeUndefined();
    expect(r.employees[1]).toMatchObject({ duplicate: true });
    expect(r.employees[1].fill_fields).toBeUndefined();
    expect(r.employees[2]).toMatchObject({ duplicate: true });
  });

  it("explains why a matching row stays a duplicate", () => {
    const r = markDuplicates(
      {
        ...base,
        employees: [
          { full_name: "Ana Pop", phone: "1" },
          { full_name: "Old Driver", phone: "1" },
          { full_name: "Ion Popescu", email: "z@x.de" },
          { full_name: "Neu Mensch", employee_code: "22", iban: "DE89370400440532013000" }, // чужой номер
          { full_name: "Mara Ionescu", employee_code: "99", phone: "1" }, // у карточки другой номер
        ],
      },
      withCards,
    );
    expect(r.employees.map((e) => e.dup_reason)).toEqual(["ambiguous", "archived", "nothing", "conflict", "conflict"]);
    expect(r.employees.every((e) => e.duplicate)).toBe(true);
  });

  it("keeps rows from our own export as updates, not fills", () => {
    const r = markDuplicates(
      { ...base, employees: [{ record_id: "e1", full_name: "Ion Popescu", phone: "+40 1" }] },
      withCards,
    );
    expect(r.employees[0]).toMatchObject({ update: true });
    expect(r.employees[0].fill_fields).toBeUndefined();
  });
});
