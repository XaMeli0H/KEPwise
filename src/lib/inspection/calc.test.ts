import { describe, it, expect } from "vitest";
import { nextInspectionDue, isInspectionDue, isInspectionRound, latestRoundByVehicle } from "./calc";
import { currentFxDue, currentFxDueByVehicle } from "./extinguisher";

describe("nextInspectionDue", () => {
  it("adds the interval (2 months) to the last inspection", () => {
    expect(nextInspectionDue("2026-01-15")).toBe("2026-03-15");
    expect(nextInspectionDue("2026-11-30")).toBe("2027-01-30");
  });
  it("returns null when never inspected", () => {
    expect(nextInspectionDue(null)).toBeNull();
  });
});

describe("isInspectionDue", () => {
  it("is due when never inspected", () => {
    expect(isInspectionDue(null, "2026-06-26")).toBe(true);
  });
  it("is due when the interval has passed", () => {
    expect(isInspectionDue("2026-04-01", "2026-06-26")).toBe(true); // due 2026-06-01
  });
  it("is not due within the interval", () => {
    expect(isInspectionDue("2026-06-01", "2026-06-26")).toBe(false); // due 2026-08-01
  });
});

describe("nextInspectionDue — граница месяца", () => {
  it("31 декабря + 2 месяца = 28 февраля, а не 3 марта", () => {
    expect(nextInspectionDue("2026-12-31", 2)).toBe("2027-02-28");
  });
  it("31 июля + 2 месяца = 30 сентября", () => {
    expect(nextInspectionDue("2026-07-31", 2)).toBe("2026-09-30");
  });
  it("обычная дата не меняется", () => {
    expect(nextInspectionDue("2026-03-15", 2)).toBe("2026-05-15");
  });
});

// Связанные фирмы (237, решение J): срок огнетушителя переезжает с машиной строкой
// `origin = 'transfer'`. Это НЕ обход: «последний обход» и график его не видят, а
// срок огнетушителя из него читается.
describe("перенесённый срок огнетушителя (origin = 'transfer')", () => {
  const round = (over: Record<string, unknown>) => ({
    vehicle_id: "v1",
    inspected_on: "2026-09-01",
    condition: 8,
    odometer: 1000,
    equipment: { fire_extinguisher: true },
    fire_extinguisher_due: null as string | null,
    origin: "inspection" as "inspection" | "transfer",
    ...over,
  });

  it("isInspectionRound: обход — да, перенос — нет, старая строка без колонки — да", () => {
    expect(isInspectionRound({ origin: "inspection" })).toBe(true);
    expect(isInspectionRound({ origin: "transfer" })).toBe(false);
    expect(isInspectionRound({})).toBe(true);
  });

  it("машина только с переносом у получателя: обхода не было — нужен сейчас, срок огнетушителя есть", () => {
    const rows = [round({ origin: "transfer", inspected_on: "2026-09-20", fire_extinguisher_due: "2027-03-31" })];
    expect(latestRoundByVehicle(rows).get("v1")).toBeUndefined();
    expect(currentFxDueByVehicle(rows).get("v1")).toBe("2027-03-31");
  });

  it("перенос новее обхода: «последний обход» — обход, а не дата переноса", () => {
    const rows = [
      round({ origin: "transfer", inspected_on: "2026-10-07", fire_extinguisher_due: "2027-03-31" }),
      round({ inspected_on: "2026-08-15", condition: 6 }),
    ];
    expect(latestRoundByVehicle(rows).get("v1")).toEqual({ inspected_on: "2026-08-15", condition: 6, odometer: 1000 });
    expect(currentFxDue(rows)).toBe("2027-03-31");
  });

  it("новый обход у получателя переписывает срок как обычно", () => {
    const rows = [
      round({ inspected_on: "2026-11-02", fire_extinguisher_due: "2028-10-31" }),
      round({ origin: "transfer", inspected_on: "2026-10-07", fire_extinguisher_due: "2027-03-31" }),
    ];
    expect(latestRoundByVehicle(rows).get("v1")?.inspected_on).toBe("2026-11-02");
    expect(currentFxDue(rows)).toBe("2028-10-31");
  });
});
