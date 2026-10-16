import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseMapOptions } from "./mapkit-client";
import { entryCamera, kepgeoMapOptions, ME_SPAN_DEG } from "./kepgeo-map";

// MapKit в тестах нет — минимальная подмена тех констант, что читают опции.
// Имя фильтра — как у настоящего MapKit 5.x (`excludingAllCategories`), не как в типах.
const EXCLUDE_ALL = { kind: "exclude-all" };
const excluding = vi.fn((list: string[]) => ({ kind: "excluding", list }));
beforeEach(() => {
  (globalThis as unknown as { mapkit: unknown }).mapkit = {
    Map: {
      MapTypes: { Standard: "standard", MutedStandard: "mutedStandard" },
      ColorSchemes: { Light: "light", Dark: "dark" },
    },
    FeatureVisibility: { Hidden: "hidden", Adaptive: "adaptive" },
    PointOfInterestFilter: { excludingAllCategories: EXCLUDE_ALL, excluding },
    PointOfInterestCategory: { Restaurant: "Restaurant", Hotel: "Hotel" },
  };
});
afterEach(() => {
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
    const P = (globalThis as unknown as { mapkit: { PointOfInterestFilter: Record<string, unknown> } }).mapkit.PointOfInterestFilter;
    delete P.excludingAllCategories;
    expect(kepgeoMapOptions(false).pointOfInterestFilter).toEqual({ kind: "excluding", list: ["Restaurant", "Hotel"] });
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

  it("пусто — none, без выдуманного Берлина", () => {
    expect(entryCamera({ me: null, lastRegion: null, fleet: null })).toEqual({ kind: "none" });
  });
});
