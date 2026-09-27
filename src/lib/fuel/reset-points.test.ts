import { describe, expect, it } from "vitest";
import { matchLegacyPoints, odometerRestores, resetPointMatchers } from "./reset-points";
import { legacyMonthEndMoment } from "./month-point";

const tz = "Europe/Berlin";

describe("точки месячных строк при обнулении топлива (28.09)", () => {
  it("пусто — нечего искать", () => {
    expect(resetPointMatchers([], tz)).toEqual({ tags: [], legacy: [] });
  });

  it("метка на каждую строку, тройка старого кода — только у строк с пробегом", () => {
    const m = resetPointMatchers(
      [
        { id: "a", vehicle_id: "v1", odometer: 143644.4, period_month: "2026-08-01" },
        { id: "b", vehicle_id: "v2", odometer: null, period_month: "2026-08-01" },
        { id: "c", vehicle_id: "v3", odometer: 0, period_month: "2026-08-01" },
      ],
      tz,
    );
    expect(m.tags).toEqual(["fuel-entry:a", "fuel-entry:b", "fuel-entry:c"]);
    expect(m.legacy).toEqual([
      { vehicle_id: "v1", odometer: 143644, recorded_at: legacyMonthEndMoment("2026-08-01", tz) },
    ]);
  });

  it("чужие точки не трогаем: другой пробег, другая машина, текст человека", () => {
    const at = legacyMonthEndMoment("2026-08-01", tz);
    const legacy = [{ vehicle_id: "v1", odometer: 1000, recorded_at: at }];
    const ids = matchLegacyPoints(
      [
        { id: "own", vehicle_id: "v1", odometer: 1000, recorded_at: at.replace(".000Z", "+00:00"), comment: "" },
        { id: "other-km", vehicle_id: "v1", odometer: 1001, recorded_at: at, comment: "" },
        { id: "other-car", vehicle_id: "v2", odometer: 1000, recorded_at: at, comment: "" },
        { id: "human", vehicle_id: "v1", odometer: 1000, recorded_at: at, comment: "обход" },
      ],
      legacy,
    );
    expect(ids).toEqual(["own"]);
  });
});

describe("обнуление не опускает пробег машины (QA 28.09, S5)", () => {
  it("возвращаем только упавший или пропавший пробег; рост не трогаем", () => {
    const before = [
      { id: "down", current_odometer: 150000 },
      { id: "same", current_odometer: 90000 },
      { id: "up", current_odometer: 50000 },
      { id: "unknown", current_odometer: null },
    ];
    const after = [
      { id: "down", current_odometer: 143644 },
      { id: "same", current_odometer: 90000 },
      { id: "up", current_odometer: 51000 },
      { id: "unknown", current_odometer: 1000 },
    ];
    expect(odometerRestores(before, after)).toEqual([{ id: "down", odometer: 150000 }]);
  });
});
