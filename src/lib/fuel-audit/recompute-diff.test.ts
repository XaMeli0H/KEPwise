import { describe, expect, it } from "vitest";
import { chunk, derivedChanged, toNumOrNull } from "./recompute-diff";
import type { Resolved } from "./resolve";

const fresh: Resolved = {
  card_id: "c1", employee_id: "e1", vehicle_id: "v1", resolution: "resolved",
  price_id: "p1", net_price: 1.7719, net_amount: 111.81,
};

describe("derivedChanged", () => {
  it("одинаковые значения — не пишем", () => {
    expect(derivedChanged({ ...fresh }, fresh)).toBe(false);
  });

  it("numeric строкой из PostgREST не считается изменением", () => {
    expect(derivedChanged({ ...fresh, net_price: "1.7719", net_amount: "111.81" }, fresh)).toBe(false);
    expect(derivedChanged({ ...fresh, net_amount: "111.810" }, fresh)).toBe(false);
  });

  it("цена пропала или поменялась — пишем", () => {
    expect(derivedChanged({ ...fresh, net_price: null, net_amount: null, price_id: null }, fresh)).toBe(true);
    expect(derivedChanged({ ...fresh, net_amount: 111.8 }, fresh)).toBe(true);
    expect(derivedChanged(fresh, { ...fresh, net_price: null, net_amount: null, price_id: null })).toBe(true);
  });

  it("сменилась привязка — пишем", () => {
    expect(derivedChanged({ ...fresh, vehicle_id: "v2" }, fresh)).toBe(true);
    expect(derivedChanged({ ...fresh, resolution: "no_holder", employee_id: null }, fresh)).toBe(true);
  });
});

describe("toNumOrNull", () => {
  it("null и пустое — null, строка — число", () => {
    expect(toNumOrNull(null)).toBeNull();
    expect(toNumOrNull(undefined)).toBeNull();
    expect(toNumOrNull("")).toBeNull();
    expect(toNumOrNull("63.10")).toBe(63.1);
    expect(toNumOrNull(0)).toBe(0);
  });
});

describe("chunk", () => {
  it("режет с хвостом и не создаёт пустых кусков", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 20)).toEqual([]);
  });
});
