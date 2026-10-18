import { describe, it, expect } from "vitest";
import { complaintStatsByKind, complaintStatsByDriver, monthlyComplaintStats, monthsBetween, recentWindowStart } from "./stats";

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
      { month: "2026-02", count: 0, totalValue: 0 },
      { month: "2026-03", count: 2, totalValue: 120 },
    ]);
  });

  // Ночной прогон 27.09 (L18): месяц без жалоб пропадал из графика и таблицы,
  // и «Δ к прошлому месяцу» сравнивала март с январём.
  it("fills empty months inside the selected period with zeros", () => {
    const out = monthlyComplaintStats(
      [{ occurred_on: "2026-08-15", value: 30 }],
      { from: "2026-07-01", to: "2026-09-27" },
    );
    expect(out).toEqual([
      { month: "2026-07", count: 0, totalValue: 0 },
      { month: "2026-08", count: 1, totalValue: 30 },
      { month: "2026-09", count: 0, totalValue: 0 },
    ]);
  });

  it("a period without complaints is a row of zeros, not nothing", () => {
    expect(monthlyComplaintStats([], { from: "2026-09-01", to: "2026-09-30" })).toEqual([
      { month: "2026-09", count: 0, totalValue: 0 },
    ]);
  });

  it("returns empty for no items", () => {
    expect(monthlyComplaintStats([])).toEqual([]);
  });
});

describe("monthsBetween", () => {
  it("crosses the year boundary", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
  it("returns nothing when the end is before the start", () => {
    expect(monthsBetween("2026-03", "2026-02")).toEqual([]);
  });
});

describe("recentWindowStart", () => {
  // L23: окно дублей считалось от UTC-«сегодня»; теперь от календарной даты фирмы.
  it("counts days back from the company's calendar date", () => {
    expect(recentWindowStart("2026-03-01", 90)).toBe("2025-12-01");
    expect(recentWindowStart("2026-09-27", 0)).toBe("2026-09-27");
  });
});

describe("complaintStatsByKind", () => {
  const k = (kind: string, status: string, value: number) => ({ kind, status, value }) as never;
  it("splits by kind; closed = isClosed(status)", () => {
    const out = complaintStatsByKind([
      k("damage", "open", 100),
      k("damage", "resolved", 50),
      k("damage", "waiting_client", 10),
      k("not_received", "lost", 200),
      k("not_received", "archived", 0),
      k("information", "no_consequence", 0),
    ]);
    expect(out).toEqual([
      { kind: "damage", count: 3, closed: 1, value: 160 },
      { kind: "not_received", count: 2, closed: 2, value: 200 },
      { kind: "information", count: 1, closed: 1, value: 0 },
    ]);
  });
  it("empty input gives empty list", () => {
    expect(complaintStatsByKind([])).toEqual([]);
  });
});
