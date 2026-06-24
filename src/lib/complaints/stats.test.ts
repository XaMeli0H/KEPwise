import { describe, it, expect } from "vitest";
import { complaintStatsByDriver } from "./stats";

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
