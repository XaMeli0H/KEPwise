import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseMapOptions } from "./mapkit-client";
import { applyKepgeoTheme, entryCamera, GERMANY_REGION, kepgeoMapOptions, ME_SPAN_DEG } from "./kepgeo-map";

// MapKit в тестах нет — минимальная подмена тех констант, что читают опции.
// Имя фильтра — как у настоящего MapKit 5.x (`excludingAllCategories`), не как в типах.
const EXCLUDE_ALL = { kind: "exclude-all" };
const excluding = vi.fn((list: string[]) => ({ kind: "excluding", list }));
const mk = () => (globalThis as unknown as { mapkit: { PointOfInterestFilter: Record<string, unknown> } }).mapkit;
beforeEach(() => {
  (globalThis as unknown as { mapkit: unknown }).mapkit = {
    Map: {
      MapTypes: { Standard: "standard", MutedStandard: "mutedStandard", Hybrid: "hybrid", Satellite: "satellite" },
      ColorSchemes: { Light: "light", Dark: "dark" },
    },
    FeatureVisibility: { Hidden: "hidden", Adaptive: "adaptive" },
    PointOfInterestFilter: { excludingAllCategories: EXCLUDE_ALL, excluding },
    PointOfInterestCategory: { Restaurant: "Restaurant", Hotel: "Hotel" },
  };
});
afterEach(() => {
  excluding.mockClear();
  delete (globalThis as unknown as { mapkit?: unknown }).mapkit;
});

describe("kepgeoMapOptions", () => {
  it.each([true, false])("приглушённая и без точек интереса (dark=%s)", (dark) => {
    const o = kepgeoMapOptions(dark);
    expect(o.mapType).toBe("mutedStandard");
    expect(o.pointOfInterestFilter).toBe(EXCLUDE_ALL);
    expect(o.colorScheme).toBe(dark ? "dark" : "light");
    expect(o.showsZoomControl).toBe(false);
  });

  it("MapKit без готового фильтра — исключаем все категории списком", () => {
    delete mk().PointOfInterestFilter.excludingAllCategories;
    expect(kepgeoMapOptions(false).pointOfInterestFilter).toEqual({ kind: "excluding", list: ["Restaurant", "Hotel"] });
  });

  it("MapKit со старым именем из типов — берём filterExcludingAllCategories", () => {
    const P = mk().PointOfInterestFilter;
    const TYPED = { kind: "typed-name" };
    delete P.excludingAllCategories;
    P.filterExcludingAllCategories = TYPED;
    expect(kepgeoMapOptions(true).pointOfInterestFilter).toBe(TYPED);
    expect(excluding).not.toHaveBeenCalled();
  });

  it("нет ни фильтра, ни списка категорий — опцию не ставим и не падаем", () => {
    delete mk().PointOfInterestFilter.excludingAllCategories;
    delete (mk() as Record<string, unknown>).PointOfInterestCategory;
    let o: ReturnType<typeof kepgeoMapOptions> | undefined;
    expect(() => (o = kepgeoMapOptions(false))).not.toThrow();
    expect(o!.mapType).toBe("mutedStandard");
    expect("pointOfInterestFilter" in o!).toBe(false);
  });

  it("сборка фильтра бросает — опцию не ставим и не падаем", () => {
    delete mk().PointOfInterestFilter.excludingAllCategories;
    excluding.mockImplementationOnce(() => {
      throw new Error("bad category");
    });
    expect("pointOfInterestFilter" in kepgeoMapOptions(false)).toBe(false);
  });

  it("смена темы на светлую оставляет приглушённую подложку", () => {
    const m = { colorScheme: "dark", mapType: "mutedStandard" } as unknown as mapkit.Map;
    applyKepgeoTheme(m, false);
    expect(m.colorScheme).toBe("light");
    expect(m.mapType).toBe("mutedStandard");
    applyKepgeoTheme(m, true);
    expect(m.colorScheme).toBe("dark");
    expect(m.mapType).toBe("mutedStandard");
  });

  it("спутник: снимок с названиями улиц, тоже без точек интереса", () => {
    const o = kepgeoMapOptions(false, "satellite");
    expect(o.mapType).toBe("hybrid");
    expect(o.pointOfInterestFilter).toBe(EXCLUDE_ALL);
  });

  it("смена темы спутник не сбрасывает; смена подложки меняет только тип", () => {
    const m = { colorScheme: "light", mapType: "hybrid" } as unknown as mapkit.Map;
    expect(applyKepgeoTheme(m, true, "satellite")).toBe(true);
    expect(m.colorScheme).toBe("dark");
    expect(m.mapType).toBe("hybrid");
    expect(applyKepgeoTheme(m, true, "map")).toBe(true);
    expect(m.mapType).toBe("mutedStandard");
  });

  it("ничего не сменилось — карту не трогаем и плитки заново не ждём", () => {
    const m = { colorScheme: "dark", mapType: "mutedStandard" } as unknown as mapkit.Map;
    const set = vi.fn();
    Object.defineProperty(m, "mapType", { get: () => "mutedStandard", set });
    expect(applyKepgeoTheme(m, true, "map")).toBe(false);
    expect(set).not.toHaveBeenCalled();
  });

  it("карта аварии не меняется: светлая — Standard, точки интереса — как у Apple", () => {
    const o = baseMapOptions(false);
    expect(o.mapType).toBe("standard");
    expect(o.pointOfInterestFilter).toBeUndefined();
  });
});

describe("entryCamera", () => {
  const me = { lat: 52.4, lon: 13.1 };
  const lastRegion = { lat: 51, lon: 12, latDelta: 0.2, lonDelta: 0.3 };
  const fleet = { minLat: 52, maxLat: 53, minLon: 13, maxLon: 14 };

  it("своя позиция — центр на мне, район ~5 км, даже если есть последний регион и парк", () => {
    const c = entryCamera({ me, lastRegion, fleet });
    expect(c.kind).toBe("me");
    expect(c.region!.lat).toBe(me.lat);
    expect(c.region!.lon).toBe(me.lon);
    expect(c.region!.latDelta).toBe(ME_SPAN_DEG);
    expect(ME_SPAN_DEG).toBeCloseTo(0.045, 6);
    // В поперечнике те же ~5 км: градус долготы на 52° короче.
    expect(c.region!.lonDelta * Math.cos((me.lat * Math.PI) / 180)).toBeCloseTo(ME_SPAN_DEG, 6);
  });

  it("позиции нет — заглушка: последний регион", () => {
    expect(entryCamera({ me: null, lastRegion, fleet })).toEqual({ kind: "last", region: lastRegion });
  });

  it("нет ни позиции, ни региона — весь парк", () => {
    const c = entryCamera({ me: null, lastRegion: null, fleet });
    expect(c.kind).toBe("fleet");
    expect(c.region).toEqual({ lat: 52.5, lon: 13.5, latDelta: 1, lonDelta: 1 });
  });

  it("геоданные запрещены — последний регион не держим, сразу весь парк", () => {
    expect(entryCamera({ me: null, lastRegion, fleet, geoDenied: true }).kind).toBe("fleet");
    expect(entryCamera({ me: null, lastRegion, fleet: null, geoDenied: true })).toEqual({ kind: "none", region: GERMANY_REGION });
    // Позиция всё же есть (пришла раньше ответа) — она главнее.
    expect(entryCamera({ me, lastRegion, fleet, geoDenied: true }).kind).toBe("me");
  });

  it("одна машина — не точка во весь экран: размах не меньше района", () => {
    const one = { minLat: 52.5, maxLat: 52.5, minLon: 13.4, maxLon: 13.4 };
    const c = entryCamera({ me: null, lastRegion: null, fleet: one });
    expect(c.kind).toBe("fleet");
    expect(c.region!.lat).toBe(52.5);
    expect(c.region!.latDelta).toBe(ME_SPAN_DEG);
    expect(c.region!.lonDelta).toBeGreaterThan(ME_SPAN_DEG);
  });

  it("пусто — none: вся Германия, а не мировая карта и не выдуманный Берлин", () => {
    const e = entryCamera({ me: null, lastRegion: null, fleet: null });
    expect(e).toEqual({ kind: "none", region: GERMANY_REGION });
    // Германия целиком: от Зюльта (55.0) до Альп (47.3), от Ахена (6.0) до Гёрлица (15.0).
    const r = e.region;
    expect(r.lat - r.latDelta / 2).toBeLessThan(47.3);
    expect(r.lat + r.latDelta / 2).toBeGreaterThan(55.0);
    expect(r.lon - r.lonDelta / 2).toBeLessThan(6.0);
    expect(r.lon + r.lonDelta / 2).toBeGreaterThan(15.0);
  });
});
