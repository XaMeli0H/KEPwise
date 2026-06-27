import { describe, it, expect } from "vitest";
import { complaintStatsByDriver, monthlyComplaintStats } from "./stats";

const c = (driver_id: string | null, driverName: string, value: number) => ({
  driver_id,
  driverName,
  value,
});

describe("complaintStatsByDriver", () => {
  it("aggregates count and total value per driver", () => {
    const out = complaintStatsByDriver([
      c("d1", "Ion", 100),
      c("d1", "Ion", 50),
      c("d2", "Petru", 200),
    ]);
    expect(out).toEqual([
      { driverId: "d1", driverName: "Ion", count: 2, totalValue: 150 },
      { driverId: "d2", driverName: "Petru", count: 1, totalValue: 200 },
    ]);
  });

  it("sorts by count desc, then value desc", () => {
    const out = complaintStatsByDriver([
      c("d1", "A", 10),
      c("d2", "B", 500),
      c("d2", "B", 100),
    ]);
    expect(out[0].driverName).toBe("B");
  });

  it("groups unassigned complaints under one bucket", () => {
    const out = complaintStatsByDriver([c(null, "—", 10), c(null, "—", 20)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ driverId: null, driverName: "—", count: 2, totalValue: 30 });
  });
});

describe("monthlyComplaintStats", () => {
  it("groups by month chronologically with count and value", () => {
    const out = monthlyComplaintStats([
      { occurred_on: "2026-03-10", value: 100 },
      { occurred_on: "2026-01-05", value: 50 },
      { occurred_on: "2026-03-22", value: 20 },
    ]);
    expect(out).toEqual([
      { month: "2026-01", count: 1, totalValue: 50 },
      { month: "2026-03", count: 2, totalValue: 120 },
    ]);
  });

  it("returns empty for no items", () => {
    expect(monthlyComplaintStats([])).toEqual([]);
  });
});
