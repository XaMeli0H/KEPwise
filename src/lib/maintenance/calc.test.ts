import { describe, expect, it } from "vitest";
import { cents, partLineCost, repairTotal, sumTotals, isUnderWarranty, hasServiceBase } from "./calc";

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
  it("округляет каждую строку до центов и складывает строки: 2 × (0,5 × 0,99) = 1,00, не 0,99", () => {
    expect(partLineCost(part(0.5, 0.99))).toBe(0.5);
    expect(repairTotal(0, [part(0.5, 0.99), part(0.5, 0.99)])).toBe(1);
    // Сырое сложение дало бы 0,99 — так раньше считали список и статистика.
    expect(cents(0.5 * 0.99 + 0.5 * 0.99)).toBe(0.99);
  });
  it("итог без хвостов float и сумма итогов — тем же правилом", () => {
    expect(repairTotal(0.1, [part(1, 0.2)])).toBe(0.3);
    expect(sumTotals([0.1, 0.2])).toBe(0.3);
    expect(sumTotals([])).toBe(0);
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

describe("partLineCost — сумма по партиям (279)", () => {
  it("предпочитает line_total: 3 × 2,83 с line_total 8,50 → 8,50, а не 8,49", () => {
    expect(partLineCost({ quantity: 3, unit_price: 2.83, line_total: 8.5 })).toBe(8.5);
  });
  it("без line_total — как раньше, количество × цена", () => {
    expect(partLineCost({ quantity: 3, unit_price: 2.83 })).toBe(8.49);
    expect(partLineCost({ quantity: 3, unit_price: 2.83, line_total: null })).toBe(8.49);
  });
});
