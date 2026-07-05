import { describe, expect, it } from "vitest";
import { aggregateFuelMonths } from "./aggregate";

const resolve = (ref: string) => (ref === "B-KW101" ? "v1" : ref === "B-KW102" ? "v2" : undefined);

describe("aggregateFuelMonths", () => {
  it("sums liters per vehicle per month", () => {
    const { months } = aggregateFuelMonths(
      [
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 62.4 },
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 58.1 },
        { vehicle_ref: "B-KW101", period_month: "2026-07", liters: 10 },
        { vehicle_ref: "B-KW102", period_month: "2026-06", liters: 40 },
      ],
      resolve,
    );
    expect(months).toHaveLength(3);
    const june1 = months.find((m) => m.vehicleId === "v1" && m.periodMonth === "2026-06-01");
    expect(june1?.liters).toBe(120.5);
    expect(june1?.odometer).toBeNull();
  });

  it("keeps the max odometer of the month when present", () => {
    const { months } = aggregateFuelMonths(
      [
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 10, odometer: 100 },
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 10, odometer: 250 },
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 10 },
      ],
      resolve,
    );
    expect(months[0].odometer).toBe(250);
  });

  it("collects unmatched refs uniquely and skips invalid rows", () => {
    const { months, unmatched } = aggregateFuelMonths(
      [
        { vehicle_ref: "GHOST", period_month: "2026-06", liters: 10 },
        { vehicle_ref: "GHOST", period_month: "2026-07", liters: 10 },
        { vehicle_ref: "B-KW101", liters: 10 }, // нет месяца
        { vehicle_ref: "B-KW101", period_month: "2026-06" }, // нет литров
        { vehicle_ref: "B-KW101", period_month: "2026-06", liters: 0 }, // 0 литров
      ],
      resolve,
    );
    expect(months).toHaveLength(0);
    expect(unmatched).toEqual(["GHOST"]);
  });

  it("normalizes period to first of month", () => {
    const { months } = aggregateFuelMonths(
      [{ vehicle_ref: "B-KW101", period_month: "2026-06-15", liters: 5 }],
      resolve,
    );
    expect(months[0].periodMonth).toBe("2026-06-01");
  });
});
