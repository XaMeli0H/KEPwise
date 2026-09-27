import { describe, expect, it, vi } from "vitest";

// query.ts тянет серверный клиент Supabase (next/headers) — чистым функциям он не нужен.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/authors", () => ({ authorNames: vi.fn() }));

import {
  computeRows,
  monthEndPoints,
  monthNorm,
  monthsNeeded,
  pointsSinceMonth,
  pointWindows,
  type MonthEndPoint,
} from "./query";

type Entry = Parameters<typeof computeRows>[1][number];

const entry = (over: Partial<Entry> = {}): Entry => ({
  id: "e1",
  vehicle_id: "v1",
  period_month: "2026-08-01",
  odometer: null,
  liters: 100,
  comment: "",
  recorded_by: null,
  ...over,
});

/** Точки журнала по месяцам: «2026-08» → показание на конец месяца. */
const points = (pairs: [string, number][]): Map<string, MonthEndPoint> =>
  new Map(pairs.map(([m, odometer]) => [m, { odometer, recordedAt: `${m}-28T12:00:00Z` }]));

const diesel = { avg_fuel_consumption: 10, fuel_type: "diesel" as const };

describe("computeRows — километры только из журнала", () => {
  it("км и расход считаются по точкам журнала, а не по числу в месячной строке", () => {
    // В строке опечатка на порядок: раньше именно она и определяла километры.
    const [row] = computeRows(diesel, [entry({ odometer: 999999 })], points([["2026-07", 10000], ["2026-08", 11000]]));
    expect(row.odometer).toBe(11000); // показание журнала
    expect(row.enteredOdometer).toBe(999999); // введённое остаётся при строке
    expect(row.km).toBe(1000);
    expect(row.lPer100).toBe(10);
    expect(row.mileageGap).toBeNull();
  });

  it("нет точки за месяц — «нет показания», а не подставленное число", () => {
    const [row] = computeRows(diesel, [entry({ odometer: 11000 })], points([["2026-07", 10000]]));
    expect(row.odometer).toBeNull();
    expect(row.km).toBeNull();
    expect(row.lPer100).toBeNull();
    expect(row.mileageGap).toBe("no_point");
  });

  it("нет точки за прошлый месяц — базу не выдумываем", () => {
    const [row] = computeRows(diesel, [entry()], points([["2026-08", 11000]]));
    expect(row.km).toBeNull();
    expect(row.mileageGap).toBe("no_base");
    expect(row.isBaseline).toBe(true);
  });

  it("база — ИМЕННО предыдущий месяц: точка трёхмесячной давности базой не становится", () => {
    // Иначе километры за три месяца встали бы рядом с литрами за один, и расход
    // вышел бы втрое ниже настоящего — тихо и правдоподобно.
    const [row] = computeRows(diesel, [entry()], points([["2026-05", 10000], ["2026-08", 13000]]));
    expect(row.km).toBeNull();
    expect(row.mileageGap).toBe("no_base");
  });

  it("показание не выросло — километров нет, и причина названа", () => {
    const [row] = computeRows(diesel, [entry()], points([["2026-07", 11000], ["2026-08", 11000]]));
    expect(row.km).toBeNull();
    expect(row.mileageGap).toBe("not_growing");
  });

  it("месяц без точки не рвёт расчёт следующего месяца", () => {
    const rows = computeRows(
      diesel,
      [entry({ id: "a", period_month: "2026-07-01" }), entry({ id: "b", period_month: "2026-08-01" })],
      points([["2026-07", 10000], ["2026-08", 11000]]),
    );
    expect(rows.map((r) => r.mileageGap)).toEqual(["no_base", null]);
    expect(rows[1].km).toBe(1000);
  });
});

describe("норма — по продукту машины (157, решение 28)", () => {
  const monthEnd = points([["2026-07", 10000], ["2026-08", 11000]]); // 1000 км

  it("электро судится по кВт-норме, а не молчит", () => {
    // 1000 км при норме 20 кВт·ч/100 км → теория 200, допуск 15 % → 230; факт 300.
    const [row] = computeRows(
      { avg_fuel_consumption: null, avg_kwh_consumption: 20, fuel_type: "electric" },
      [entry({ liters: 300 })],
      monthEnd,
      15,
    );
    expect(row.anomaly).toBe(true);
  });

  it("литровая норма к электро не применяется", () => {
    expect(monthNorm({ avg_fuel_consumption: 10, avg_kwh_consumption: null, fuel_type: "electric" })).toBeNull();
    const [row] = computeRows(
      { avg_fuel_consumption: 10, avg_kwh_consumption: null, fuel_type: "electric" },
      [entry({ liters: 300 })],
      monthEnd,
      15,
    );
    expect(row.anomaly).toBe(false); // нормы нет — упрекать нечем
  });

  it("дизель — по литровой норме", () => {
    expect(monthNorm({ avg_fuel_consumption: 10, avg_kwh_consumption: 20, fuel_type: "diesel" })).toBe(10);
    const [row] = computeRows(diesel, [entry({ liters: 130 })], monthEnd, 15);
    expect(row.anomaly).toBe(true); // теория 100, допуск 115, факт 130
  });
});

describe("monthEndPoints", () => {
  it("за месяц берётся ПОСЛЕДНЯЯ живая точка", () => {
    const byVehicle = monthEndPoints(
      [
        { vehicle_id: "v1", odometer: 1000, recorded_at: "2026-08-05T08:00:00Z" },
        { vehicle_id: "v1", odometer: 1400, recorded_at: "2026-08-28T08:00:00Z" },
        { vehicle_id: "v1", odometer: 1200, recorded_at: "2026-08-12T08:00:00Z" },
      ],
      "Europe/Berlin",
    );
    expect(byVehicle.get("v1")?.get("2026-08")?.odometer).toBe(1400);
  });

  it("точка «0 км» показанием месяца не становится", () => {
    // Прод, 21.09: акт передачи с пустым одометром писал точку 0 км, и месяц отвечал
    // «0 км · передача» у машины с 143 644 км. Настоящая точка месяца должна выжить,
    // а при единственной нулевой месяца не должно быть вовсе — экран скажет «нет
    // показания», а не соврёт нулём.
    const byVehicle = monthEndPoints(
      [
        { vehicle_id: "v1", odometer: 143_644, recorded_at: "2026-09-05T08:00:00Z" },
        { vehicle_id: "v1", odometer: 0, recorded_at: "2026-09-14T08:00:00Z" },
        { vehicle_id: "v2", odometer: 0, recorded_at: "2026-09-14T08:00:00Z" },
      ],
      "Europe/Berlin",
    );
    expect(byVehicle.get("v1")?.get("2026-09")?.odometer).toBe(143_644);
    expect(byVehicle.get("v2")).toBeUndefined();
  });

  it("месяц режется по поясу фирмы, а не по UTC", () => {
    // 2026-09-01 00:30 по Берлину — это 2026-08-31 22:30 UTC. По UTC точка ушла бы в
    // август, и августовские километры выросли бы на ночной пробег.
    const byVehicle = monthEndPoints(
      [{ vehicle_id: "v1", odometer: 500, recorded_at: "2026-08-31T22:30:00Z" }],
      "Europe/Berlin",
    );
    expect(byVehicle.get("v1")?.has("2026-09")).toBe(true);
    expect(byVehicle.get("v1")?.has("2026-08")).toBe(false);
  });
});

describe("окно журнала", () => {
  it("точки нужны с месяца ПЕРЕД самым ранним считаемым", () => {
    expect(pointsSinceMonth(["2026-08", "2026-03", "2026-05"])).toBe("2026-02");
    expect(pointsSinceMonth(["2026-01"])).toBe("2025-12");
  });

  it("нет строк — нет и запроса за точками", () => {
    expect(pointsSinceMonth([])).toBeNull();
  });

  it("списку хватает последних месяцев каждой машины", () => {
    const entries = [
      entry({ id: "a", vehicle_id: "v1", period_month: "2026-01-01" }),
      entry({ id: "b", vehicle_id: "v1", period_month: "2026-07-01" }),
      entry({ id: "c", vehicle_id: "v1", period_month: "2026-08-01" }),
      entry({ id: "d", vehicle_id: "v2", period_month: "2026-08-01" }),
    ];
    expect(monthsNeeded(entries, 2).sort()).toEqual(["2026-07", "2026-08", "2026-08"]);
    expect(monthsNeeded(entries, null)).toHaveLength(4);
  });
});

describe("pointWindows — окно журнала списка машин (ночной аудит 27.09, перф)", () => {
  it("машина со старой последней строкой не тянет журнал всего парка — у неё своё узкое окно", () => {
    const entries = [
      entry({ id: "a", vehicle_id: "fresh", period_month: "2026-08-01" }),
      entry({ id: "b", vehicle_id: "fresh", period_month: "2026-09-01" }),
      entry({ id: "c", vehicle_id: "old", period_month: "2024-03-01" }),
    ];
    const w = pointWindows(entries, 2, "2026-06");
    expect(w.shared).toBe("2026-07");
    expect(w.separate).toEqual([{ vehicleId: "old", since: "2024-02", until: "2024-04" }]);
  });

  it("все машины свежие — одно общее окно, отдельных нет", () => {
    const entries = [
      entry({ id: "a", vehicle_id: "v1", period_month: "2026-09-01" }),
      entry({ id: "b", vehicle_id: "v2", period_month: "2026-08-01" }),
    ];
    expect(pointWindows(entries, 2, "2026-06")).toEqual({ shared: "2026-07", separate: [] });
  });

  it("строк нет — нет и запросов", () => {
    expect(pointWindows([], 2, "2026-06")).toEqual({ shared: null, separate: [] });
  });
});
