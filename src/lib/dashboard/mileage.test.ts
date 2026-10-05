import { describe, it, expect } from "vitest";
import { mileageSeries, monthBounds, readingsFromRpc } from "./mileage";
import { trendMonths } from "./months";

// bound 0 = 2026-07-01, 1 = 08-01, 2 = 09-01, 3 = 10-01 (UTC для простоты)
const B = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01"];
const bounds = (months: number) => B.map((d) => `${d}T00:00:00Z`).slice(0, months + 1);
// recordedAt — день, когда записано последнее показание до этой границы
const r = (boundIndex: number, odometer: number, recordedAt: string, vehicleId = "v1") => ({
  boundIndex,
  vehicleId,
  odometer,
  recordedAt: `${recordedAt}T12:00:00Z`,
});

describe("mileageSeries", () => {
  it("обычные месяцы суммируются по машинам", () => {
    const s = mileageSeries(
      [r(0, 1000, "2026-06-28"), r(1, 3000, "2026-07-28"), r(0, 500, "2026-06-28", "v2"), r(1, 1500, "2026-07-28", "v2")],
      bounds(1),
    );
    expect(s.km).toEqual([3000]);
    expect(s.dataStart).toBe("2026-07");
  });

  it("машина без показания до окна в первом месяце не считается", () => {
    const s = mileageSeries([r(1, 90000, "2026-07-28")], bounds(1));
    expect(s.km).toEqual([null]);
    expect(s.dataStart).toBeNull();
  });

  it("пропуск в показаниях делится поровну", () => {
    // точка 28.06 = 1000, в июле и августе точек нет, 28.09 = 4000
    const s = mileageSeries(
      [r(0, 1000, "2026-06-28"), r(1, 1000, "2026-06-28"), r(2, 1000, "2026-06-28"), r(3, 4000, "2026-09-28")],
      bounds(3),
    );
    expect(s.km).toEqual([1000, 1000, 1000]);
  });

  it("стоянка с точками того же значения — честный ноль, не пропуск", () => {
    const s = mileageSeries([r(0, 1000, "2026-06-28"), r(1, 1000, "2026-07-28"), r(2, 4000, "2026-08-28")], bounds(2));
    expect(s.km).toEqual([0, 3000]);
  });

  it("отрицательная разница — ноль", () => {
    expect(mileageSeries([r(0, 5000, "2026-06-28"), r(1, 4000, "2026-07-28")], bounds(1)).km).toEqual([0]);
  });

  it("пропуски в конце окна остаются нулём, а не null", () => {
    // после июля точек нет: август и сентябрь — пропуски без закрывающей дельты
    const s = mileageSeries(
      [r(0, 1000, "2026-06-28"), r(1, 2000, "2026-07-28"), r(2, 2000, "2026-07-28"), r(3, 2000, "2026-07-28")],
      bounds(3),
    );
    expect(s.km).toEqual([1000, 0, 0]);
  });

  it("месяц, где считается только одна из машин, не null; у второй до окна данных нет", () => {
    const s = mileageSeries(
      [r(0, 100, "2026-06-28"), r(1, 600, "2026-07-28"), r(1, 90000, "2026-07-28", "v2"), r(2, 91000, "2026-08-28", "v2"), r(2, 600, "2026-07-28")],
      bounds(2),
    );
    // v1: июль 500, август 0 (точек нет → пропуск в конце); v2 в июле без базы, в августе 1000
    expect(s.km).toEqual([500, 1000]);
  });

  it("dataStart берётся из переданных подписей месяцев", () => {
    const s = mileageSeries(
      [r(0, 1000, "2026-06-28"), r(1, 1500, "2026-07-28")],
      bounds(1),
      ["2026-07"],
    );
    expect(s.dataStart).toBe("2026-07");
  });
});

describe("monthBounds", () => {
  it("полночь Берлина в UTC", () => {
    const b = monthBounds(trendMonths("2026-10-05"), "Europe/Berlin");
    expect(b).toHaveLength(14);
    expect(b[0]).toBe("2025-09-30T22:00:00.000Z");
    expect(b[13]).toBe("2026-10-05T22:00:00.000Z");
  });

  it("переход на зимнее время учтён: ноябрь — UTC+1", () => {
    const b = monthBounds(trendMonths("2026-11-10", 2), "Europe/Berlin");
    expect(b).toEqual(["2026-09-30T22:00:00.000Z", "2026-10-31T23:00:00.000Z", "2026-11-10T23:00:00.000Z"]);
  });
});

describe("readingsFromRpc", () => {
  const bs = ["2026-07-01T00:00:00Z", "2026-08-01T00:00:00Z"];
  it("сопоставляет границу по моменту, а не по строке (+00 вместо Z)", () => {
    const out = readingsFromRpc(
      [{ bound: "2026-08-01T00:00:00+00:00", vehicle_id: "v1", odometer: 1200, recorded_at: "2026-07-30T10:00:00Z" }],
      bs,
    );
    expect(out).toEqual([{ boundIndex: 1, vehicleId: "v1", odometer: 1200, recordedAt: "2026-07-30T10:00:00Z" }]);
  });
  it("граница вне запрошенных — ошибка, а не тихий пропуск", () => {
    expect(() =>
      readingsFromRpc([{ bound: "2026-09-01T00:00:00Z", vehicle_id: "v1", odometer: 1, recorded_at: "2026-08-30T00:00:00Z" }], bs),
    ).toThrow(/mileage_unknown_bound/);
  });
});
