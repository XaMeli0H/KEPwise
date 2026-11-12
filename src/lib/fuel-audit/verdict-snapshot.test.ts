import { describe, expect, it } from "vitest";
import { planVerdictLapses, productChanged, snapshotDelta, verdictStillHolds } from "./verdict-snapshot";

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

describe("решение не переживает смену продукта (12.11, AdBlue вне аудита)", () => {
  const decidedAt = "2026-11-05T10:00:00+00:00";
  const lapseOf = (rule: string, decided: Record<string, string | number> | null, stored: Record<string, string | number> | null, now: Record<string, string | number>) =>
    planVerdictLapses(
      [{ dedupe_key: "k", rule, details: now }],
      new Map([["k", { id: "1", status: "ok", status_at: decidedAt, decided_details: decided, details: stored }]]),
    ).lapses;

  it("A11 про AdBlue «в порядке» → дизель с меньшими числами: решение гаснет, прежнее — в след", () => {
    const decided = { reason: "group", product: "adblue", consumption: 46.3, bound: 5.5, median: 3.1, count: 17 };
    const now = { reason: "group", product: "diesel", consumption: 14, bound: 12.5, median: 10.5, count: 17 };
    const lapses = lapseOf("A11", decided, decided, now);
    expect(lapses).toHaveLength(1);
    expect(lapses[0]).toMatchObject({ id: "1", expectedStatus: "ok", expectedStatusAt: decidedAt });
    expect(lapses[0].details).toMatchObject({ product: "diesel", prev_status: "ok", prev_decided: { product: "adblue", consumption: 46.3 } });
  });

  it("A11, вариант «прошлый год» — так же", () => {
    const decided = { reason: "lastYear", product: "adblue", consumption: 4, lastYear: 1.5 };
    expect(lapseOf("A11", decided, decided, { reason: "lastYear", product: "diesel", consumption: 3, lastYear: 2 })).toHaveLength(1);
  });

  it("N и A8: продукт сменился при меньших числах — гаснет", () => {
    const n = { product: "adblue", consumption: 4, liters: 60, km: 1500 };
    expect(lapseOf("N", n, n, { product: "diesel", consumption: 3, liters: 50, km: 1500 })).toHaveLength(1);
    const a8 = { product: "adblue", liters: 35, capacity: 20, count: 2 };
    expect(lapseOf("A8", a8, a8, { product: "diesel", liters: 30, capacity: 80, count: 2 })).toHaveLength(1);
  });

  it("в снимке продукта нет — сравниваем с сохранёнными details до перезаписи", () => {
    expect(lapseOf("N", null, { product: "adblue", consumption: 4 }, { product: "diesel", consumption: 3 })).toHaveLength(1);
    expect(lapseOf("N", { consumption: 4 }, { product: "adblue", consumption: 4 }, { product: "diesel", consumption: 3 })).toHaveLength(1);
  });

  it("тот же продукт, числа меньше — держится, как раньше", () => {
    const d = { product: "diesel", consumption: 15, liters: 150, km: 1000 };
    expect(lapseOf("N", d, d, { product: "diesel", consumption: 14, liters: 140, km: 1000 })).toEqual([]);
  });

  it("продукта нет ни у прежней, ни у новой — держится, как раньше", () => {
    const d = { count: 3, liters: 90 };
    expect(lapseOf("A9", d, d, { count: 2, liters: 60 })).toEqual([]);
    expect(productChanged(null, null, { count: 2 })).toBe(false);
    // У новой продукта нет — сравнивать нечего.
    expect(productChanged({ product: "adblue" }, null, { count: 2 })).toBe(false);
  });

  it("закрытый месяц: смена продукта решение не гасит (числа — как всегда)", () => {
    const d = { product: "diesel", consumption: 15, count: 17 };
    const stored = new Map([["k", { id: "1", status: "ok", status_at: decidedAt, decided_details: d, details: d }]]);
    const now = [{ dedupe_key: "k", rule: "A11", details: { product: "petrol", consumption: 14, count: 17 } }];
    expect(planVerdictLapses(now, stored, new Set(["k"])).lapses).toEqual([]);
    expect(planVerdictLapses(now, stored).lapses).toHaveLength(1);
  });
});
