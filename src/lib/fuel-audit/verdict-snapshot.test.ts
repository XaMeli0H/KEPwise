import { describe, expect, it } from "vitest";
import { planVerdictLapses, snapshotDelta, verdictStillHolds } from "./verdict-snapshot";

describe("verdictStillHolds", () => {
  it("гаснет, когда содержание выросло", () => {
    expect(verdictStillHolds("A9", { count: 1 }, { count: 6 })).toBe(false);
    expect(verdictStillHolds("N", { liters: 180 }, { liters: 360 })).toBe(false);
    expect(verdictStillHolds("N", { consumption: 12.1 }, { consumption: 14.8 })).toBe(false);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2105 })).toBe(false);
  });
  it("держится при уменьшении, в допуске, без изменений и без снимка", () => {
    expect(verdictStillHolds("A9", { count: 6 }, { count: 4 })).toBe(true);
    expect(verdictStillHolds("N", { liters: 180 }, { liters: 180.3 })).toBe(true);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2100 })).toBe(true);
    expect(verdictStillHolds("K", { km: 2100 }, { km: 2100.9 })).toBe(true);
    expect(verdictStillHolds("A1", null, { liters: 40 })).toBe(true);
  });
  it("поля, которого нет в обоих снимках, не касается", () => {
    expect(verdictStillHolds("A1", { liters: 40 }, { liters: 40, count: undefined as never })).toBe(true);
  });
});

describe("snapshotDelta", () => {
  it("отдаёт первое выросшее поле", () => {
    expect(snapshotDelta({ count: 1 }, { count: 6 })).toEqual({ field: "count", was: 1, now: 6 });
    expect(snapshotDelta({ count: 1, liters: 10 }, { count: 3, liters: 99 })?.field).toBe("count");
    expect(snapshotDelta({ count: 1, liters: 10 }, { count: 1, liters: 99 })?.field).toBe("liters");
  });
  it("null, когда ничего не выросло", () => {
    expect(snapshotDelta(null, { count: 6 })).toBeNull();
    expect(snapshotDelta({ count: 6 }, { count: 6 })).toBeNull();
  });
});

describe("fail-closed сравнение", () => {
  it("несравнимые снимки гасят решение", () => {
    expect(verdictStillHolds("A9", { count: 1, liters: 40 }, { liters: 40 })).toBe(false);
    expect(verdictStillHolds("N", { consumption: 12 }, { consumption: "n/a" })).toBe(false);
    expect(snapshotDelta({ count: 1, liters: 40 }, { liters: 40 })).toBeNull();
  });
  it("посторонние поля игнорируются", () => {
    expect(
      verdictStillHolds("A3", { liters: 10, product: "diesel" }, { liters: 10, product: "diesel", date: "2026-09-03" }),
    ).toBe(true);
  });
});

describe("planVerdictLapses", () => {
  const row = (details: Record<string, string | number>) => [{ dedupe_key: "k", rule: "A9", details }];
  const st = (o: Partial<Parameters<typeof planVerdictLapses>[1] extends ReadonlyMap<string, infer V> ? V : never>) =>
    new Map([["k", { id: "1", status: "open", status_at: null, decided_details: null, details: null, ...o }]]);

  it("открытая со следом — переносим", () => {
    const p = planVerdictLapses(row({ count: 5 }), st({ details: { prev_decided: { count: 1 }, prev_status: "ok" } }));
    expect(p.carry.get("k")).toEqual({ prev_decided: { count: 1 }, prev_status: "ok" });
    expect(p.lapses).toEqual([]);
  });
  it("открытая без следа — не трогаем", () => {
    const p = planVerdictLapses(row({ count: 5 }), st({ details: { count: 4 } }));
    expect(p.carry.size).toBe(0);
    expect(p.lapses).toEqual([]);
  });
  it("решена и держится — не трогаем, след не переносим", () => {
    const p = planVerdictLapses(
      row({ count: 5 }),
      st({ status: "ok", decided_details: { count: 5 }, details: { prev_decided: { count: 1 }, prev_status: "ok" } }),
    );
    expect(p.carry.size).toBe(0);
    expect(p.lapses).toEqual([]);
  });
  it("решена и выросла — гасим с прочитанными status/status_at", () => {
    const p = planVerdictLapses(
      row({ count: 6 }),
      st({ id: "9", status: "ok", status_at: "2026-10-01T10:00:00+00:00", decided_details: { count: 1 } }),
    );
    expect(p.lapses).toEqual([
      {
        id: "9",
        details: { count: 6, prev_decided: { count: 1 }, prev_status: "ok" },
        expectedStatus: "ok",
        expectedStatusAt: "2026-10-01T10:00:00+00:00",
      },
    ]);
  });
  it("снимок со следом прошлого круга — в новый след идёт без вложенных prev_*: строка не растёт с каждым кругом", () => {
    // Решение вынесли по находке, у которой в details лежал след прежнего погасшего решения:
    // база скопировала details в снимок целиком, вместе с prev_decided и prev_status.
    const decided = { count: 3, prev_decided: { count: 1 }, prev_status: "ok" } as unknown as Record<string, string | number>;
    const p = planVerdictLapses(row({ count: 6 }), st({ id: "9", status: "violation", status_at: null, decided_details: decided }));
    expect(p.lapses).toHaveLength(1);
    expect(p.lapses[0].details).toEqual({ count: 6, prev_decided: { count: 3 }, prev_status: "violation" });
  });
});
