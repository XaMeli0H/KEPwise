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
  const item = {
    compatible_models: [
      { make: "MERCEDES-BENZ", model: "Sprinter" },
      { make: "FORD", model: "Transit" },
    ],
  };
  const v = (make: string, model: string, year?: number | null) => ({
    id: "v",
    make,
    model,
    year,
    current_odometer: 0,
  });
  it("matches make+model by planKey (case and punctuation insensitive)", () => {
    expect(itemFitsVehicle(item, v("Mercedes-Benz", "sprinter"))).toBe(true);
    expect(itemFitsVehicle(item, v("Mercedes Benz", "Sprinter"))).toBe(true);
    expect(itemFitsVehicle(item, v("FORD", "Transit"))).toBe(true);
  });
  it("rejects other models", () => {
    expect(itemFitsVehicle(item, v("FIAT", "Ducato"))).toBe(false);
    expect(itemFitsVehicle(item, v("MERCEDES-BENZ", "eSprinter"))).toBe(false);
  });
  it("planKey keeps digits: «Sprinter» does NOT fit «Sprinter 316» (keys sprinter vs sprinter316)", () => {
    expect(itemFitsVehicle(item, v("Mercedes-Benz", "Sprinter 316"))).toBe(false);
    const own = { compatible_models: [{ make: "Mercedes-Benz", model: "Sprinter 316" }] };
    expect(itemFitsVehicle(own, v("Mercedes-Benz", "sprinter-316"))).toBe(true);
  });
  it("uses make_key/model_key when present", () => {
    const keyed = { compatible_models: [{ make: "x", model: "y", make_key: "ford", model_key: "transit" }] };
    expect(itemFitsVehicle(keyed, v("Ford", "Transit"))).toBe(true);
  });
  it("empty list = универсальная позиция, подходит всем", () => {
    expect(itemFitsVehicle({ compatible_models: [] }, v("FIAT", "Ducato"))).toBe(true);
  });
  it("year range: outside → false, inside → true, vehicle without year passes by keys", () => {
    const ranged = { compatible_models: [{ make: "Ford", model: "Transit", year_from: 2019, year_to: 2022 }] };
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2018))).toBe(false);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2023))).toBe(false);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2020))).toBe(true);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", null))).toBe(true);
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
