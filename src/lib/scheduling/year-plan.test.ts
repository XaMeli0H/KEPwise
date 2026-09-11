import { describe, it, expect } from "vitest";
import { buildYearPlan } from "./year-plan";

describe("buildYearPlan", () => {
  it("counts inclusive days into the right month", () => {
    const rows = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-03-10", ends_on: "2026-03-14" }],
      2026,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].perMonth[2]).toBe(5); // March, 10..14 inclusive
    expect(rows[0].total).toBe(5);
  });

  it("splits a period across months", () => {
    const [row] = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-01-30", ends_on: "2026-02-02" }],
      2026,
    );
    expect(row.perMonth[0]).toBe(2); // Jan 30,31
    expect(row.perMonth[1]).toBe(2); // Feb 1,2
    expect(row.total).toBe(4);
  });

  it("clamps to the requested year and ignores other years", () => {
    const rows = buildYearPlan(
      [
        { employee_id: "a", starts_on: "2025-12-28", ends_on: "2026-01-02" },
        { employee_id: "b", starts_on: "2027-01-01", ends_on: "2027-01-05" },
      ],
      2026,
    );
    const a = rows.find((r) => r.employee_id === "a")!;
    expect(a.perMonth[0]).toBe(2); // only Jan 1,2 of 2026
    expect(rows.find((r) => r.employee_id === "b")).toBeUndefined();
  });

  it("aggregates multiple periods per employee", () => {
    const [row] = buildYearPlan(
      [
        { employee_id: "a", starts_on: "2026-05-01", ends_on: "2026-05-03" },
        { employee_id: "a", starts_on: "2026-08-10", ends_on: "2026-08-11" },
      ],
      2026,
    );
    expect(row.perMonth[4]).toBe(3);
    expect(row.perMonth[7]).toBe(2);
    expect(row.total).toBe(5);
  });

  it("открытый период считается до конца года — человек всё ещё отсутствует", () => {
    // Так же, как в месячном календаре: null = отсутствует и сегодня.
    const [row] = buildYearPlan(
      [{ employee_id: "a", starts_on: "2026-06-15", ends_on: null }],
      2026,
    );
    expect(row.perMonth[5]).toBe(16); // 15–30 июня
    expect(row.perMonth[11]).toBe(31);
    expect(row.total).toBe(200);
  });
});
