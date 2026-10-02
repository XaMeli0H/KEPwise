import { describe, expect, it } from "vitest";
import { percentile, splitPerf } from "./perf-split";

describe("splitPerf — переход отдельно от открытия приложения (02.10)", () => {
  it("холодные запуски стартовой страницы не портят её переходы", () => {
    const rows = [
      ...Array.from({ length: 18 }, (_, i) => ({ path: "/fleet", device: "phone", ttfb_ms: 300, nav_ms: 1000 + i * 80 })),
      ...Array.from({ length: 7 }, (_, i) => ({ path: "/fleet", device: "phone", ttfb_ms: null, nav_ms: 30 + i * 3 })),
    ];
    const { nav, open } = splitPerf(rows);
    expect(nav).toEqual([{ path: "/fleet", device: "phone", samples: 7, p50: 39, p95: 47 }]);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ device: "phone", samples: 18 });
    expect(open[0].p95).toBeGreaterThan(2000);
  });

  it("открытия сводятся по устройству, переходы — по странице и устройству", () => {
    const { nav, open } = splitPerf([
      { path: "/fleet", device: "phone", ttfb_ms: 200, nav_ms: 900 },
      { path: "/employees", device: "phone", ttfb_ms: 250, nav_ms: 1100 },
      { path: "/employees", device: "desktop", ttfb_ms: null, nav_ms: 200 },
      { path: "/employees", device: "phone", ttfb_ms: null, nav_ms: 260 },
    ]);
    expect(open.map((o) => [o.device, o.samples])).toEqual([["phone", 2]]);
    expect(nav.map((n) => `${n.path}:${n.device}`)).toEqual(["/employees:phone", "/employees:desktop"]);
  });

  it("percentile как percentile_cont; пусто — null", () => {
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([], 0.95)).toBeNull();
  });
});
