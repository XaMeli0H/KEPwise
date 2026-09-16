import { describe, expect, it } from "vitest";
import { findPrice, groupPricesByPeriod } from "./prices";

const base1 = { id: "b1", product: "diesel", valid_from: "2026-08-01", valid_to: "2026-08-15", station_id: null, net_price: 1.72 } as const;
const base2 = { id: "b2", product: "diesel", valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: null, net_price: 1.7719 } as const;
const gb1 = { id: "g1", product: "diesel", valid_from: "2026-08-01", valid_to: "2026-08-15", station_id: "gb", net_price: 1.715 } as const;
const gbAdblue = { id: "g2", product: "adblue", valid_from: "2026-08-01", valid_to: "2026-08-31", station_id: "gb", net_price: 0.65 } as const;

describe("findPrice", () => {
  const prices = [base1, base2, gb1];

  it("prefers station price", () => expect(findPrice(prices, "diesel", "gb", "2026-08-10")?.id).toBe("g1"));
  it("falls back to base", () => expect(findPrice(prices, "diesel", "other", "2026-08-10")?.id).toBe("b1"));
  it("station without override in second half uses base", () => expect(findPrice(prices, "diesel", "gb", "2026-08-20")?.id).toBe("b2"));
  it("returns null when nothing covers the date", () => expect(findPrice(prices, "diesel", "gb", "2026-09-01")).toBeNull());
  it("respects product", () => expect(findPrice(prices, "adblue", "gb", "2026-08-10")).toBeNull());

  it("a station price for another product does not shadow the base price", () => {
    const withAdblue = [base1, base2, gbAdblue];
    expect(findPrice(withAdblue, "diesel", "gb", "2026-08-10")?.id).toBe("b1");
  });
});

describe("groupPricesByPeriod", () => {
  it("свежий период сверху, базовая строка первой внутри периода", () => {
    const groups = groupPricesByPeriod([gb1, base2, base1, gbAdblue]);
    expect(groups.map((g) => [g.from, g.to])).toEqual([
      ["2026-08-16", "2026-08-31"],
      ["2026-08-01", "2026-08-31"],
      ["2026-08-01", "2026-08-15"],
    ]);
    // Внутри 1–15 базовая цена стоит перед исключением станции, хотя в списке была после.
    expect(groups[2].rows.map((r) => r.id)).toEqual(["b1", "g1"]);
  });

  it("разные пары дат не слипаются в один период", () => {
    const month = { id: "m", product: "diesel", valid_from: "2026-08-01", valid_to: "2026-08-31", station_id: null, net_price: 1.8 } as const;
    const groups = groupPricesByPeriod([base1, month]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ from: "2026-08-01", to: "2026-08-31" });
    expect(groups[1]).toMatchObject({ from: "2026-08-01", to: "2026-08-15" });
  });

  it("пустой список — пустая таблица, а не строка-пустышка", () => {
    expect(groupPricesByPeriod([])).toEqual([]);
  });
});
