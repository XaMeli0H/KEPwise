// src/lib/scheduling/absence.test.ts
import { describe, expect, it } from "vitest";
import {
  ABSENCE_RED,
  ABSENCE_YELLOW,
  absentEmployeesInRange,
  countAbsentOnDate,
  dayAbsenceStatus,
} from "./absence";

describe("dayAbsenceStatus (spec M7: green ok, yellow 2-3, red critical)", () => {
  it("is green for 0 or 1 absent", () => {
    expect(dayAbsenceStatus(0)).toBe("green");
    expect(dayAbsenceStatus(1)).toBe("green");
  });
  it("is yellow at the yellow threshold up to red-1", () => {
    expect(dayAbsenceStatus(ABSENCE_YELLOW)).toBe("yellow");
    expect(dayAbsenceStatus(ABSENCE_RED - 1)).toBe("yellow");
  });
  it("is red at the red threshold and above", () => {
    expect(dayAbsenceStatus(ABSENCE_RED)).toBe("red");
    expect(dayAbsenceStatus(99)).toBe("red");
  });
});

describe("countAbsentOnDate", () => {
  const absences = [
    { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-15" },
    { employee_id: "b", starts_on: "2026-06-14", ends_on: null },
    { employee_id: "c", starts_on: "2026-06-01", ends_on: "2026-06-05" },
  ];
  it("counts absences that span the date (inclusive, open = ongoing)", () => {
    expect(countAbsentOnDate(absences, "2026-06-14")).toBe(2);
    expect(countAbsentOnDate(absences, "2026-06-03")).toBe(1);
    expect(countAbsentOnDate(absences, "2026-06-20")).toBe(1);
  });
  it("counts each employee once even with overlapping absences", () => {
    const dup = [
      { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-15" },
      { employee_id: "a", starts_on: "2026-06-12", ends_on: "2026-06-13" },
    ];
    expect(countAbsentOnDate(dup, "2026-06-13")).toBe(1);
  });
});

describe("absentEmployeesInRange", () => {
  it("returns the distinct employee ids absent on any day in [from,to]", () => {
    const absences = [
      { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-11" },
      { employee_id: "b", starts_on: "2026-06-20", ends_on: "2026-06-21" },
    ];
    const ids = absentEmployeesInRange(absences, "2026-06-08", "2026-06-14");
    expect([...ids].sort()).toEqual(["a"]);
  });
});
