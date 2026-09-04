import { describe, expect, it } from "vitest";
import {
  daysUntil,
  isLowStock,
  itemFitsVehicle,
  nextCheckDate,
  modelKey,
  stockBalance,
  stockValue,
} from "./logic";

describe("stockBalance", () => {
  it("sums incoming minus outgoing", () => {
    expect(
      stockBalance([
        { kind: "in", quantity: 100 },
        { kind: "out", quantity: 40 },
        { kind: "in", quantity: 5 },
      ]),
    ).toBe(65);
  });
  it("handles fractional liters", () => {
    expect(
      stockBalance([
        { kind: "in", quantity: 20.5 },
        { kind: "out", quantity: 0.5 },
      ]),
    ).toBe(20);
  });
  it("is 0 with no movements", () => {
    expect(stockBalance([])).toBe(0);
  });
  it("can go negative (склад догоняет реальность, не блокируем)", () => {
    expect(stockBalance([{ kind: "out", quantity: 3 }])).toBe(-3);
  });
});

describe("isLowStock", () => {
  it("true only below a positive minimum", () => {
    expect(isLowStock(2, 4)).toBe(true);
    expect(isLowStock(4, 4)).toBe(false);
    expect(isLowStock(5, 4)).toBe(false);
  });
  it("min 0 means no threshold", () => {
    expect(isLowStock(0, 0)).toBe(false);
    expect(isLowStock(-1, 0)).toBe(false);
  });
});

describe("nextCheckDate", () => {
  it("adds the interval in months", () => {
    expect(nextCheckDate("2026-01-15", 12)).toBe("2027-01-15");
    expect(nextCheckDate("2026-03-01", 6)).toBe("2026-09-01");
  });
  it("clamps month-end overflow (31 Jan + 1 мес не перескакивает в март)", () => {
    expect(nextCheckDate("2026-01-31", 1)).toBe("2026-02-28");
  });
  it("null without interval or without last check", () => {
    expect(nextCheckDate("2026-01-15", null)).toBeNull();
    expect(nextCheckDate(null, 12)).toBeNull();
  });
});

describe("daysUntil", () => {
  it("positive for future, negative for past", () => {
    expect(daysUntil("2026-09-10", "2026-09-01")).toBe(9);
    expect(daysUntil("2026-08-30", "2026-09-01")).toBe(-2);
    expect(daysUntil("2026-09-01", "2026-09-01")).toBe(0);
  });
});

describe("itemFitsVehicle", () => {
  const models = [
    { make: "MERCEDES-BENZ", model: "Sprinter" },
    { make: "FORD", model: "Transit" },
  ];
  it("matches make+model case-insensitively", () => {
    expect(itemFitsVehicle(models, { make: "Mercedes-Benz", model: "sprinter" })).toBe(true);
    expect(itemFitsVehicle(models, { make: "FORD", model: "Transit" })).toBe(true);
  });
  it("rejects other models", () => {
    expect(itemFitsVehicle(models, { make: "FIAT", model: "Ducato" })).toBe(false);
    expect(itemFitsVehicle(models, { make: "MERCEDES-BENZ", model: "eSprinter" })).toBe(false);
  });
  it("empty list = универсальная позиция, подходит всем", () => {
    expect(itemFitsVehicle([], { make: "FIAT", model: "Ducato" })).toBe(true);
  });
});

describe("stockValue", () => {
  it("sums balance × last price, skipping unpriced and negative rows", () => {
    expect(
      stockValue([
        { balance: 10, lastUnitPrice: 2.5 },
        { balance: 4, lastUnitPrice: null },
        { balance: -2, lastUnitPrice: 100 },
      ]),
    ).toBe(25);
  });
});

describe("modelKey", () => {
  it("normalises make+model to a stable lowercase key", () => {
    expect(modelKey({ make: "MERCEDES-BENZ", model: "Sprinter" })).toBe("mercedes-benz|sprinter");
    expect(modelKey({ make: "Ford", model: "Transit" })).toBe(modelKey({ make: "FORD", model: "TRANSIT" }));
  });
});
