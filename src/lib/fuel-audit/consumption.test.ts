// Задача 3 плана 2026-09-20: расход по интервалам одометра.
// Границы взяты из § 5.3 спека: интервал (a, b] — заправка ровно в момент точки
// принадлежит интервалу, который ЗАКАНЧИВАЕТСЯ этой точкой, а не начинается ею.
import { describe, expect, it } from "vitest";
import { buildIntervals, consumptionForPeriod, type FuelRow, type OdoPoint } from "./consumption";

const pt = (recordedAt: string, odometer: number, source = "manual"): OdoPoint => ({
  recordedAt,
  odometer,
  source,
});
const row = (occurredAt: string, liters: number, product: FuelRow["product"] = "diesel"): FuelRow => ({
  occurredAt,
  liters,
  product,
});

describe("buildIntervals", () => {
  it("две точки и три заправки между ними складывает литры в один интервал", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1500)];
    const rows = [
      row("2026-06-02T08:00:00Z", 40),
      row("2026-06-04T08:00:00Z", 35),
      row("2026-06-06T08:00:00Z", 25),
    ];
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(500);
    expect(intervals[0].byProduct).toHaveLength(1);
    expect(intervals[0].byProduct[0].liters).toBe(100);
    // 100 л на 500 км = 20 л/100км
    expect(intervals[0].byProduct[0].consumption).toBe(20);
  });

  it("точка «0 км» из журнала выброшена, а не режет цепочку", () => {
    // Такие точки писала передача авто с пустым полем одометра (до 169). В цепочке
    // они дают интервал в минус до себя и весь пробег машины после — правило P и
    // правило N считали бы по выдуманным числам.
    const points = [
      pt("2026-06-01T00:00:00Z", 1000),
      pt("2026-06-05T00:00:00Z", 0, "handover"),
      pt("2026-06-08T00:00:00Z", 1500),
    ];
    const intervals = buildIntervals(points, [row("2026-06-06T08:00:00Z", 50)]);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(500);
    expect(intervals[0].from).toBe("2026-06-01T00:00:00Z");
    expect(intervals[0].to).toBe("2026-06-08T00:00:00Z");
    expect(intervals[0].byProduct[0].consumption).toBe(10);
  });

  it("заправка ровно в момент второй точки входит в интервал, который ею заканчивается", () => {
    const points = [
      pt("2026-06-01T00:00:00Z", 1000),
      pt("2026-06-08T00:00:00Z", 1500),
      pt("2026-06-15T00:00:00Z", 2000),
    ];
    const rows = [row("2026-06-08T00:00:00Z", 50)];
    const intervals = buildIntervals(points, rows);
    const first = intervals.find((i) => i.from === points[0].recordedAt && i.to === points[1].recordedAt);
    const second = intervals.find((i) => i.from === points[1].recordedAt && i.to === points[2].recordedAt);
    expect(first?.byProduct[0]?.liters).toBe(50);
    // интервал существует всегда, но заправок в его окне не было — byProduct пуст
    expect(second?.byProduct).toEqual([]);
  });

  it("заправка ровно в момент первой точки НЕ входит в интервал (граница полуоткрытая)", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1500)];
    const rows = [
      row("2026-06-01T00:00:00Z", 999), // ровно на границе a — не считается
      row("2026-06-03T00:00:00Z", 10), // держит запись живой, чтобы проверить сумму
    ];
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].byProduct[0].liters).toBe(10);
  });

  it("показание не растёт (km = 0) — интервал остаётся, расход null", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1000)];
    const rows = [row("2026-06-03T00:00:00Z", 40)];
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(0);
    expect(intervals[0].byProduct[0].consumption).toBeNull();
  });

  it("показание идёт назад (km < 0) — интервал остаётся, расход null", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1500), pt("2026-06-08T00:00:00Z", 1000)];
    const rows = [row("2026-06-03T00:00:00Z", 40)];
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(-500);
    expect(intervals[0].byProduct[0].consumption).toBeNull();
  });

  it("в окне не было ни одной заправки — интервал всё равно есть, byProduct пуст", () => {
    // Иначе правило P слепо именно там, где опечатку в одометре видно лучше всего:
    // на месяце без единой заправки.
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1500)];
    const intervals = buildIntervals(points, []);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(500);
    expect(intervals[0].byProduct).toEqual([]);
  });

  it("нет заправок И показание идёт назад — интервал с отрицательным km, это и должно поймать правило P", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1500), pt("2026-06-08T00:00:00Z", 1000)];
    const intervals = buildIntervals(points, []);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].km).toBe(-500);
    expect(intervals[0].byProduct).toEqual([]);
  });

  it("дизель и AdBlue в одном интервале — одна запись интервала с двумя продуктами внутри", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1500)];
    const rows = [
      row("2026-06-02T00:00:00Z", 60, "diesel"),
      row("2026-06-04T00:00:00Z", 3, "adblue"),
    ];
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    const diesel = intervals[0].byProduct.find((p) => p.product === "diesel");
    const adblue = intervals[0].byProduct.find((p) => p.product === "adblue");
    expect(diesel?.liters).toBe(60);
    expect(adblue?.liters).toBe(3);
    // литры не смешаны — общий km интервала один на двоих, каждый продукт свой расход
    expect(intervals[0].km).toBe(500);
  });

  it("сутки не календарные: полночь по Берлину рвёт календарную дату, а точная разница — пара минут", () => {
    // 31.05 23:59+02:00 = 21:59 UTC того же дня; 01.06 00:01+02:00 = 22:01 UTC ПРЕДЫДУЩЕГО
    // дня по UTC-часам, то есть разница — 2 минуты, хотя календарные даты разные.
    const points = [pt("2026-05-31T23:59:00+02:00", 1000), pt("2026-06-01T00:01:00+02:00", 1001)];
    const intervals = buildIntervals(points, []);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].days).toBeCloseTo(2 / 1440, 6);
    expect(intervals[0].days).not.toBeCloseTo(1, 1);
  });

  it("одна точка не даёт ни одного интервала", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000)];
    const rows = [row("2026-06-02T00:00:00Z", 40)];
    expect(buildIntervals(points, rows)).toEqual([]);
  });

  it("без точек вообще не даёт ни одного интервала", () => {
    expect(buildIntervals([], [])).toEqual([]);
  });

  it("заправка до первой точки в расчёт не идёт (интервала для неё нет)", () => {
    const points = [pt("2026-06-01T00:00:00Z", 1000), pt("2026-06-08T00:00:00Z", 1500)];
    const rows = [row("2026-05-20T00:00:00Z", 999)]; // задолго до первой точки
    const intervals = buildIntervals(points, rows);
    expect(intervals).toHaveLength(1);
    expect(intervals[0].byProduct).toEqual([]); // интервал есть (пара точек одна), заправка в него не попала
  });
});

describe("consumptionForPeriod", () => {
  const points = [
    pt("2026-06-01T00:00:00Z", 1000),
    pt("2026-06-11T00:00:00Z", 2000), // +1000 км за 10 суток
    pt("2026-06-21T00:00:00Z", 2600), // +600 км за 10 суток
  ];
  const rows = [row("2026-06-05T00:00:00Z", 100), row("2026-06-15T00:00:00Z", 60)];
  const intervals = buildIntervals(points, rows);

  it("период точно по точкам не помечается оценочным", () => {
    const result = consumptionForPeriod(intervals, "diesel", points[0].recordedAt, points[1].recordedAt);
    expect(result).not.toBeNull();
    expect(result?.estimated).toBe(false);
    expect(result?.km).toBe(1000);
    expect(result?.liters).toBe(100);
    expect(result?.consumption).toBe(10);
  });

  it("период точно по нескольким интервалам подряд не помечается оценочным", () => {
    const result = consumptionForPeriod(intervals, "diesel", points[0].recordedAt, points[2].recordedAt);
    expect(result?.estimated).toBe(false);
    expect(result?.km).toBe(1600);
    expect(result?.liters).toBe(160);
  });

  it("период внутри интервала помечается оценочным и делит пропорционально дням", () => {
    // с 1 по 6 июня — 5 из 10 суток первого интервала (1000 км, 100 л) → половина
    const result = consumptionForPeriod(intervals, "diesel", "2026-06-01T00:00:00Z", "2026-06-06T00:00:00Z");
    expect(result).not.toBeNull();
    expect(result?.estimated).toBe(true);
    expect(result?.km).toBe(500);
    expect(result?.liters).toBe(50);
    expect(result?.consumption).toBe(10);
  });

  it("нет заправок этого продукта нигде в периоде — null, а не нулевые цифры", () => {
    const result = consumptionForPeriod(intervals, "adblue", points[0].recordedAt, points[1].recordedAt);
    expect(result).toBeNull();
  });

  it("период вне диапазона точек — null", () => {
    const result = consumptionForPeriod(intervals, "diesel", "2026-01-01T00:00:00Z", "2026-01-10T00:00:00Z");
    expect(result).toBeNull();
  });

  it("расход null внутри учтённых интервалов даёт null и на периоде", () => {
    const flatPoints = [pt("2026-06-01T00:00:00Z", 5000), pt("2026-06-11T00:00:00Z", 5000)];
    const flatRows = [row("2026-06-05T00:00:00Z", 40)];
    const flatIntervals = buildIntervals(flatPoints, flatRows);
    const result = consumptionForPeriod(flatIntervals, "diesel", flatPoints[0].recordedAt, flatPoints[1].recordedAt);
    expect(result).not.toBeNull();
    expect(result?.km).toBe(0);
    expect(result?.consumption).toBeNull();
  });

  it("период шире цепочки точек — числа оценочные, даже если каждый интервал совпал с границей", () => {
    // Аудит за весь июнь, а последняя точка снята 21-го: считать можно только по 20 суткам
    // из 29. Каждый интервал лёг внутрь периода целиком, поэтому проверка «совпал ли
    // интервал с периодом» молчит — а данных за хвост периода нет.
    const result = consumptionForPeriod(intervals, "diesel", "2026-06-01T00:00:00Z", "2026-06-30T00:00:00Z");
    expect(result).not.toBeNull();
    expect(result?.km).toBe(1600);
    expect(result?.estimated).toBe(true);
  });

  it("интервал без заправок этого продукта в периоде добавляет только km, не литры", () => {
    // Между 11 и 21 июня AdBlue не покупали вовсе, но в периоде есть другой интервал
    // с AdBlue — км из "пустого" окна должны войти в знаменатель расхода.
    const mixedRows = [...rows, row("2026-06-03T00:00:00Z", 5, "adblue")];
    const mixedIntervals = buildIntervals(points, mixedRows);
    const result = consumptionForPeriod(mixedIntervals, "adblue", points[0].recordedAt, points[2].recordedAt);
    expect(result).not.toBeNull();
    expect(result?.km).toBe(1600); // km обоих интервалов, хотя AdBlue заливали только в первом
    expect(result?.liters).toBe(5);
  });
});
