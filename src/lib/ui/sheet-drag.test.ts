import { describe, expect, it } from "vitest";
import {
  clampHeight,
  decideListGesture,
  EDGE_SNAP_PX,
  FLICK_PX_PER_MS,
  GLIDE_MAX_PX,
  heightPercent,
  isCollapsed,
  OVERDRAG_PX,
  parseStoredFraction,
  releaseHeight,
  releaseVelocity,
  RELEASE_STALE_MS,
  springAt,
  springSettled,
  rubberband,
  sheetBounds,
  snapNearEdges,
  stepHeight,
  toggleHeight,
  velocityFrom,
} from "./sheet-drag";

const b = { min: 80, max: 700 };

describe("границы шторки", () => {
  it("максимум — область минус зазор, минимум не выше максимума", () => {
    expect(sheetBounds(780, 80, 8)).toEqual({ min: 80, max: 772 });
    expect(sheetBounds(60, 80, 8)).toEqual({ min: 52, max: 52 });
    expect(sheetBounds(-5, 80, 8)).toEqual({ min: 0, max: 0 });
  });

  it("зажим держит высоту в границах, мусор — к минимуму", () => {
    expect(clampHeight(50, b)).toBe(80);
    expect(clampHeight(900, b)).toBe(700);
    expect(clampHeight(333, b)).toBe(333);
    expect(clampHeight(Number.NaN, b)).toBe(80);
  });
});

describe("пружина при перетаскивании", () => {
  it("внутри — как есть, выше максимума — упор", () => {
    expect(rubberband(400, b)).toBe(400);
    expect(rubberband(760, b)).toBe(700);
  });

  it("ниже минимума тянется всё туже и не дальше предела", () => {
    const a = rubberband(70, b);
    const c = rubberband(0, b);
    expect(a).toBeLessThan(80);
    expect(a).toBeGreaterThan(70);
    expect(c).toBeLessThan(a);
    expect(rubberband(-100000, b)).toBeGreaterThan(80 - OVERDRAG_PX);
  });
});

describe("прилипание только у краёв", () => {
  it("в середине остаётся где отпустили", () => {
    expect(snapNearEdges(300, b)).toBe(300);
    expect(snapNearEdges(80 + EDGE_SNAP_PX + 1, b)).toBe(80 + EDGE_SNAP_PX + 1);
  });

  it("рядом с краем — к краю", () => {
    expect(snapNearEdges(80 + EDGE_SNAP_PX, b)).toBe(80);
    expect(snapNearEdges(690, b)).toBe(700);
    expect(snapNearEdges(20, b)).toBe(80);
  });
});

describe("решение при отпускании", () => {
  it("без скорости — ровно там, где отпустили", () => {
    expect(releaseHeight(412, 0, b)).toBe(412);
  });

  it("медленное движение — короткий доезд, не дальше предела", () => {
    const h = releaseHeight(400, 0.5, b);
    expect(h).toBeGreaterThan(400);
    expect(h).toBeLessThanOrEqual(400 + GLIDE_MAX_PX);
  });

  it("при «меньше движения» доезда нет", () => {
    expect(releaseHeight(400, 0.5, b, { reducedMotion: true })).toBe(400);
  });

  it("резкий взмах — до края в его сторону", () => {
    expect(releaseHeight(400, FLICK_PX_PER_MS, b)).toBe(700);
    expect(releaseHeight(400, -FLICK_PX_PER_MS * 2, b)).toBe(80);
    expect(releaseHeight(400, -FLICK_PX_PER_MS * 2, b, { reducedMotion: true })).toBe(80);
  });

  it("утянутая ниже минимума возвращается к минимуму", () => {
    expect(releaseHeight(rubberband(20, b), 0, b)).toBe(80);
  });

  it("мусор в скорости не ломает", () => {
    expect(releaseHeight(400, Number.NaN, b)).toBe(400);
  });
});

describe("скорость пальца", () => {
  it("по окну последних 100 мс", () => {
    const s = [
      { t: 0, h: 100 },
      { t: 500, h: 100 },
      { t: 550, h: 130 },
      { t: 600, h: 160 },
    ];
    expect(velocityFrom(s)).toBeCloseTo(60 / 100);
  });

  it("пауза перед отпусканием — ноль, а не давний рывок", () => {
    const s = [
      { t: 0, h: 100 },
      { t: 20, h: 300 },
      { t: 400, h: 300 },
    ];
    expect(velocityFrom(s)).toBe(0);
  });

  it("вниз — отрицательная; мало замеров — ноль", () => {
    expect(velocityFrom([{ t: 0, h: 400 }, { t: 50, h: 300 }])).toBe(-2);
    expect(velocityFrom([{ t: 0, h: 400 }])).toBe(0);
    expect(velocityFrom([{ t: 5, h: 400 }, { t: 5, h: 500 }])).toBe(0);
  });
});

describe("клавиатура и нажатие на ручку", () => {
  it("стрелки шагают и доходят до краёв", () => {
    expect(stepHeight(300, 1, b, 62)).toBe(362);
    expect(stepHeight(300, -1, b, 62)).toBe(238);
    expect(stepHeight(95, -1, b, 62)).toBe(80);
    expect(stepHeight(680, 1, b, 62)).toBe(700);
  });

  it("нажатие: открытая — свернуть, свёрнутая — к последней открытой или к середине", () => {
    expect(toggleHeight(400, b, null)).toBe(80);
    expect(toggleHeight(80, b, 520)).toBe(520);
    expect(toggleHeight(82, b, null)).toBe(390);
    expect(toggleHeight(80, b, 80)).toBe(390);
    expect(toggleHeight(80, b, 9999)).toBe(700);
  });

  it("свёрнута — с допуском на округление", () => {
    expect(isCollapsed(83, b)).toBe(true);
    expect(isCollapsed(90, b)).toBe(false);
  });

  it("проценты для aria", () => {
    expect(heightPercent(80, b)).toBe(0);
    expect(heightPercent(700, b)).toBe(100);
    expect(heightPercent(390, b)).toBe(50);
    expect(heightPercent(100, { min: 100, max: 100 })).toBe(100);
  });
});

describe("высота на сессию", () => {
  it("только доля 0…1", () => {
    expect(parseStoredFraction("0.42")).toBe(0.42);
    expect(parseStoredFraction(null)).toBeNull();
    expect(parseStoredFraction("")).toBeNull();
    expect(parseStoredFraction("abc")).toBeNull();
    expect(parseStoredFraction("1.5")).toBeNull();
    expect(parseStoredFraction("-0.1")).toBeNull();
  });
});

describe("жест в списке", () => {
  it("вниз у верха списка — едет шторка", () => {
    expect(decideListGesture({ dy: 5, scrollTop: 0, scrollable: true })).toBe("sheet");
  });
  it("вниз посреди списка — прокрутка", () => {
    expect(decideListGesture({ dy: 5, scrollTop: 120, scrollable: true })).toBe("scroll");
  });
  it("вверх — прокрутка", () => {
    expect(decideListGesture({ dy: -5, scrollTop: 0, scrollable: true })).toBe("scroll");
  });
  it("список не прокручивается — шторка в обе стороны", () => {
    expect(decideListGesture({ dy: -5, scrollTop: 0, scrollable: false })).toBe("sheet");
    expect(decideListGesture({ dy: 5, scrollTop: 0, scrollable: false })).toBe("sheet");
  });
});

describe("доезд после отпускания", () => {
  it("стартует с точки и скорости пальца — без прыжка", () => {
    const start = springAt(-200, 1.5, 0);
    expect(start.x).toBe(-200);
    expect(start.v).toBeCloseTo(1.5);
    // Первый кадр (16 мс) — сдвиг примерно на скорость пальца × кадр, не больше.
    const first = springAt(-200, 1.5, 16);
    expect(first.x - start.x).toBeGreaterThan(0);
    expect(first.x - start.x).toBeLessThan(1.5 * 16 * 1.2);
  });

  it("доезжает без перелёта цели и успокаивается", () => {
    let prev = -300;
    for (let t = 0; t <= 600; t += 16) {
      const { x } = springAt(-300, 1.2, t);
      expect(x).toBeLessThanOrEqual(0.0001);
      expect(x).toBeGreaterThanOrEqual(prev - 0.0001);
      prev = x;
    }
    const end = springAt(-300, 1.2, 600);
    expect(springSettled(end.x, end.v)).toBe(true);
    expect(springSettled(-3, 0)).toBe(false);
    expect(springSettled(0.2, 0.5)).toBe(false);
  });

  it("с места (клавиатура, нажатие) — тоже плавно, 95 % пути за четверть секунды", () => {
    expect(Math.abs(springAt(100, 0, 250).x)).toBeLessThan(5);
    expect(Math.abs(springAt(100, 0, 16).x)).toBeGreaterThan(95);
  });

  it("пауза пальца перед отпусканием — скорости нет", () => {
    const samples = [
      { t: 0, h: 300 },
      { t: 16, h: 330 },
      { t: 32, h: 360 },
    ];
    expect(releaseVelocity(samples, 40)).toBeCloseTo(60 / 32);
    expect(releaseVelocity(samples, 32 + RELEASE_STALE_MS + 1)).toBe(0);
    expect(releaseVelocity([{ t: 0, h: 1 }], 5)).toBe(0);
  });
});
