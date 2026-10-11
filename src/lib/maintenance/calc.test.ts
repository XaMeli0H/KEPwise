import { describe, expect, it } from "vitest";
import { repairTotal, isUnderWarranty, lastServiceOdometer, hasServiceBase } from "./calc";

describe("repairTotal", () => {
  const part = (quantity: number, unit_price: number, removed_at: string | null = null) => ({
    quantity,
    unit_price,
    removed_at,
  });
  it("labour plus quantity × unit price", () => {
    expect(repairTotal(100, [part(2, 25), part(1, 25)])).toBe(175);
  });
  it("labour only when no parts", () => {
    expect(repairTotal(80, [])).toBe(80);
  });
  it("handles zero labour and fractional quantity", () => {
    expect(repairTotal(0, [part(1.5, 40)])).toBe(60);
  });
  it("ignores removed parts", () => {
    expect(repairTotal(10, [part(1, 50), part(3, 100, "2026-10-11T10:00:00Z")])).toBe(60);
  });
});

describe("isUnderWarranty", () => {
  it("true when expiry is in the future", () => {
    expect(isUnderWarranty("2027-01-01", "2026-06-18")).toBe(true);
  });
  it("true on the expiry day", () => {
    expect(isUnderWarranty("2026-06-18", "2026-06-18")).toBe(true);
  });
  it("false when expired", () => {
    expect(isUnderWarranty("2025-01-01", "2026-06-18")).toBe(false);
  });
  it("false when no warranty date", () => {
    expect(isUnderWarranty(null, "2026-06-18")).toBe(false);
  });
});

describe("lastServiceOdometer", () => {
  it("закрытых ТО нет — счётчик не трогаем", () => {
    expect(lastServiceOdometer([], 40_000)).toBeNull();
  });

  it("берёт пробег из самого ТО, а не текущий пробег машины", () => {
    // Тот самый случай: ТО сделали на 25 000, запись завели на 40 000.
    expect(lastServiceOdometer([{ occurred_on: "2026-05-10", odometer: 25_000 }], 40_000)).toBe(25_000);
  });

  it("пробег в записи пуст — берёт текущий (ТО сделали сейчас)", () => {
    expect(lastServiceOdometer([{ occurred_on: "2026-09-22", odometer: null }], 40_000)).toBe(40_000);
  });

  it("решает дата ТО: старое ТО, занесённое позже, счётчик назад не тянет", () => {
    const rows = [
      { occurred_on: "2026-08-01", odometer: 38_000 },
      { occurred_on: "2026-05-10", odometer: 25_000 },
    ];
    expect(lastServiceOdometer(rows, 41_000)).toBe(38_000);
  });

  it("два ТО в один день — побеждает больший пробег", () => {
    const rows = [
      { occurred_on: "2026-08-01", odometer: 38_000 },
      { occurred_on: "2026-08-01", odometer: 38_400 },
    ];
    expect(lastServiceOdometer(rows, 41_000)).toBe(38_400);
  });

  it("в один день пустой пробег считается текущим и побеждает меньший вписанный", () => {
    const rows = [
      { occurred_on: "2026-09-22", odometer: 30_000 },
      { occurred_on: "2026-09-22", odometer: null },
    ];
    expect(lastServiceOdometer(rows, 41_000)).toBe(41_000);
  });

  it("запись без даты не участвует", () => {
    const rows = [
      { occurred_on: "", odometer: 99_000 },
      { occurred_on: "2026-05-10", odometer: 25_000 },
    ];
    expect(lastServiceOdometer(rows, 40_000)).toBe(25_000);
  });
});

describe("hasServiceBase", () => {
  it("без первого ТО счётчика нет", () => {
    // Машина из импорта: пробега последнего ТО нет, и «до ТО» посчиталось бы от нуля.
    expect(hasServiceBase(0)).toBe(false);
    expect(hasServiceBase(null)).toBe(false);
    expect(hasServiceBase(undefined)).toBe(false);
  });

  it("первое ТО внесено — счётчик показываем", () => {
    expect(hasServiceBase(25_000)).toBe(true);
  });
});
