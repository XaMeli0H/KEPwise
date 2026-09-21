import { describe, expect, it } from "vitest";
import { fineStatsByDriver } from "./by-driver";

const f = (p: Partial<Parameters<typeof fineStatsByDriver>[0][number]>) => ({
  driver_id: "e1" as string | null,
  driver_source: "assignment" as const,
  driver_unresolved: false,
  occurred_at: "2026-06-15T10:00:00Z",
  kind: "speed" as const,
  amount: 60 as number | null,
  charged_to_driver: false,
  charged_amount: null as number | null,
  voided_at: null as string | null,
  ...p,
});

describe("статистика по водителям", () => {
  it("складывает штрафы и удержания одного человека", () => {
    const [row] = fineStatsByDriver(
      [f({}), f({ amount: 40, kind: "parking", charged_to_driver: true, charged_amount: 40 })],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(row).toMatchObject({ driverId: "e1", count: 2, amount: 100, chargedAmount: 40 });
    expect(row.byKind.speed).toBe(1);
    expect(row.byKind.parking).toBe(1);
  });
  it("ошибочный штраф в статистику не входит", () => {
    expect(
      fineStatsByDriver(
        [f({ voided_at: "2026-07-01T00:00:00Z" })],
        "2026-01-01",
        "2026-12-31",
        "Europe/Berlin",
      ),
    ).toEqual([]);
  });
  it("нарушение в 23:50 по Берлину считается берлинским днём, а не UTC-завтра", () => {
    // 2026-06-30T21:50:00Z = 30.06 23:50 по Берлину: период по июнь включительно берёт.
    expect(
      fineStatsByDriver(
        [f({ occurred_at: "2026-06-30T21:50:00Z" })],
        "2026-06-01",
        "2026-06-30",
        "Europe/Berlin",
      ),
    ).toHaveLength(1);
  });
  it("строки без водителя собираются в одну с driverId = null", () => {
    const rows = fineStatsByDriver(
      [
        f({ driver_id: null, driver_source: null, driver_unresolved: true }),
        f({ driver_id: null, driver_source: null }),
      ],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(rows.filter((r) => r.driverId === null)).toHaveLength(1);
    expect(rows.find((r) => r.driverId === null)!.count).toBe(2);
  });
  it("подстановка нынешним водителем считается отдельно — достоверность ниже", () => {
    const [row] = fineStatsByDriver(
      [f({ driver_source: "current" })],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(row.currentSourceCount).toBe(1);
  });
  it("порядок — по сумме вниз, при равенстве по числу штрафов", () => {
    const rows = fineStatsByDriver(
      [f({ driver_id: "a", amount: 30 }), f({ driver_id: "b", amount: 200 })],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(rows.map((r) => r.driverId)).toEqual(["b", "a"]);
  });
  it("штраф без суммы не ломает счёт: строка считается, сумма не растёт", () => {
    const [row] = fineStatsByDriver(
      [f({ amount: null })],
      "2026-01-01",
      "2026-12-31",
      "Europe/Berlin",
    );
    expect(row).toMatchObject({ count: 1, amount: 0 });
  });
});
