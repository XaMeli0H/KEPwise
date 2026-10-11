import { describe, expect, it } from "vitest";
import { legacyMonthsFromEntries, mainProductOf, monthlyFuelByVehicle } from "./monthly-fuel";

const tx = (local: string, liters: number, product: "diesel" | "adblue" | "electric" = "diesel", net: number | null = null) =>
  ({ occurred_local: local, occurred_at: `${local}:00+02:00`, liters, product, net_amount: net });
const pt = (at: string, odometer: number) => ({ recordedAt: at, odometer, source: "manual" });
// Границы сентября по Берлину (CEST, +02:00).
const POINTS = [pt("2026-08-31T22:00:00Z", 10000), pt("2026-09-30T22:00:00Z", 11000)];

describe("monthlyFuelByVehicle", () => {
  it("две заправки дизеля и точки на границах месяца — литры, км, расход", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 40, "diesel", 60), tx("2026-09-20T10:00", 60, "diesel", 90)], POINTS, [], "diesel");
    expect(r).toEqual([{ month: "2026-09", product: "diesel", liters: 100, netAmount: 150, km: 1000, per100: 10, source: "transactions", estimated: false }]);
  });

  it("месяц без заправок, но со старой записью — источник entries, основной продукт машины", () => {
    const r = monthlyFuelByVehicle([], [], [{ period_month: "2026-08-01", liters: 80, km: 900 }], "petrol");
    expect(r).toEqual([{ month: "2026-08", product: "petrol", liters: 80, netAmount: null, km: 900, per100: (80 * 100) / 900, source: "entries", estimated: false }]);
  });

  it("месяц и с заправками, и со старой записью — только заправки", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100)], POINTS, [{ period_month: "2026-09-01", liters: 80, km: 900 }], "diesel");
    expect(r).toHaveLength(1);
    expect(r[0].source).toBe("transactions");
    expect(r[0].liters).toBe(100);
  });

  it("соседние месяцы: заправки одного, старая запись другого", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100)], POINTS, [{ period_month: "2026-08-01", liters: 80, km: null }], "diesel");
    expect(r.map((x) => [x.month, x.source])).toEqual([["2026-08", "entries"], ["2026-09", "transactions"]]);
    expect(r[0].per100).toBeNull();
  });

  it("AdBlue — км и расход null, дизель считается", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100), tx("2026-09-06T10:00", 5, "adblue")], POINTS, [], "diesel");
    const blue = r.find((x) => x.product === "adblue");
    expect(blue).toMatchObject({ liters: 5, km: null, per100: null });
    expect(r[0].product).toBe("diesel");
    expect(r[0].per100).toBe(10);
  });

  it("месяц с одним AdBlue не гасит старую запись основного топлива", () => {
    const r = monthlyFuelByVehicle([tx("2026-08-05T10:00", 10, "adblue")], [], [{ period_month: "2026-08-01", liters: 80, km: 900 }], "diesel");
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ product: "diesel", source: "entries", liters: 80, km: 900 });
    expect(r[1]).toMatchObject({ product: "adblue", source: "transactions", liters: 10, km: null });
  });

  it("точка одометра внутри месяца — км делится пропорционально, как consumptionForPeriod", () => {
    // Интервал 15.09 → 15.10 (30 суток) с 3000 км; в сентябре лежат 16 суток из 30 → 1600 км.
    const pts = [pt("2026-09-14T22:00:00Z", 20000), pt("2026-10-14T22:00:00Z", 23000)];
    const r = monthlyFuelByVehicle([tx("2026-09-20T10:00", 150)], pts, [], "diesel");
    expect(r[0].km).toBeCloseTo(1600, 0);
    // Литры строки — заправки месяца (150), а расход — доля интервала: тройка не делится ровно.
    expect(r[0].estimated).toBe(true);
    expect(r[0].liters).toBe(150);
  });

  it("estimated — только когда км месяца получены пропорцией; без км и у чужого продукта — false", () => {
    const exact = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100), tx("2026-09-06T10:00", 5, "adblue")], POINTS, [], "diesel");
    expect(exact.map((x) => x.estimated)).toEqual([false, false]);
    const noKm = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100)], [POINTS[0]], [], "diesel");
    expect(noKm[0].estimated).toBe(false);
  });

  it("меньше двух точек одометра — км и расход null", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100)], [POINTS[0]], [], "diesel");
    expect(r[0]).toMatchObject({ liters: 100, km: null, per100: null });
  });

  it("основной продукт неизвестен — км нигде не считаются, старые строки считаются дизелем", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-05T10:00", 100)], POINTS, [{ period_month: "2026-08-01", liters: 10, km: 100 }], null);
    expect(r.find((x) => x.month === "2026-09")?.km).toBeNull();
    expect(r.find((x) => x.month === "2026-08")?.product).toBe("diesel");
  });

  it("старая запись без литров не даёт строки", () => {
    expect(monthlyFuelByVehicle([], [], [{ period_month: "2026-08-01", liters: null, km: 5 }], "diesel")).toEqual([]);
  });

  it("заправка за полночь по Берлину относится к месяцу по локальному времени", () => {
    const r = monthlyFuelByVehicle([tx("2026-09-30T23:50", 50)], POINTS, [], "diesel");
    expect(r[0].month).toBe("2026-09");
  });
});

describe("legacyMonthsFromEntries", () => {
  it("км месяца — разность показаний; первая запись без км", () => {
    const r = legacyMonthsFromEntries([
      { period_month: "2026-08-01", odometer: 12000, liters: 120 },
      { period_month: "2026-07-01", odometer: 11000, liters: 110 },
    ]);
    expect(r).toEqual([
      { period_month: "2026-07-01", liters: 110, km: null },
      { period_month: "2026-08-01", liters: 120, km: 1000 },
    ]);
  });
  it("показание не растёт или не указано — км null", () => {
    const r = legacyMonthsFromEntries([
      { period_month: "2026-07-01", odometer: 12000, liters: 1 },
      { period_month: "2026-08-01", odometer: null, liters: 1 },
      { period_month: "2026-09-01", odometer: 11000, liters: 1 },
    ]);
    expect(r.map((x) => x.km)).toEqual([null, null, null]);
  });
});

describe("legacyMonthsFromEntries — пропуски", () => {
  it("после пропуска в несколько месяцев км нет: литры одного месяца не делятся на путь нескольких", () => {
    const r = legacyMonthsFromEntries([
      { period_month: "2026-01-01", odometer: 10000, liters: 100 },
      { period_month: "2026-02-01", odometer: 11000, liters: 100 },
      { period_month: "2026-06-01", odometer: 31000, liters: 100 },
      { period_month: "2026-07-01", odometer: 32000, liters: 100 },
    ]);
    expect(r.map((x) => x.km)).toEqual([null, 1000, null, 1000]);
  });
  it("месяц без показания между двумя с показанием: следующий — без км", () => {
    const r = legacyMonthsFromEntries([
      { period_month: "2026-01-01", odometer: 10000, liters: 100 },
      { period_month: "2026-02-01", odometer: null, liters: 100 },
      { period_month: "2026-03-01", odometer: 12000, liters: 100 },
      { period_month: "2026-04-01", odometer: 13000, liters: 100 },
    ]);
    expect(r.map((x) => x.km)).toEqual([null, null, null, 1000]);
  });
  it("соседние месяцы через границу года считаются", () => {
    const r = legacyMonthsFromEntries([
      { period_month: "2025-12-01", odometer: 10000, liters: 100 },
      { period_month: "2026-01-01", odometer: 10800, liters: 100 },
    ]);
    expect(r[1].km).toBe(800);
  });
});

describe("mainProductOf", () => {
  it("тип топлива → продукт", () => {
    expect(mainProductOf("petrol")).toBe("petrol");
    expect(mainProductOf("electric")).toBe("electric");
    expect(mainProductOf("diesel")).toBe("diesel");
    expect(mainProductOf(null)).toBeNull();
  });
});
