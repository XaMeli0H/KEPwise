import { describe, expect, it } from "vitest";
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { pointStateParts } from "./point-state";

const zone: KepgeoZone = { id: "z1", name: "Depot Nord", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: [], kind: "depot", icon: null, color: null };
const f = {
  t: (k: string) => k,
  tf: (k: string, p: Record<string, string | number>) => `${k}:${p.time ?? p.v}`,
  time: () => "17:30",
};
const at = "2026-10-27T15:30:00Z";

describe("pointStateParts — строка состояния с местом (§ 3.4)", () => {
  it("едет — как раньше, без места, даже внутри зоны", () => {
    expect(pointStateParts({ state: "moving", silentLong: false, speedKmh: 47.6, at }, zone, f)).toEqual({
      place: null,
      text: "kgStateMoving · kgSpeed:48",
    });
  });

  it("стоит в зоне — место и «с {time}»", () => {
    expect(pointStateParts({ state: "parked", silentLong: false, speedKmh: 0, at }, zone, f)).toEqual({ place: zone, text: "kgSinceTime:17:30" });
  });

  it("стоит вне зон — «стоит с {time}», как раньше", () => {
    expect(pointStateParts({ state: "parked", silentLong: false, speedKmh: 0, at }, null, f)).toEqual({ place: null, text: "kgStateParked:17:30" });
  });

  it("нет свежих данных в зоне — место и «нет свежих данных с {time}»", () => {
    expect(pointStateParts({ state: "stale", silentLong: false, speedKmh: null, at }, zone, f)).toEqual({ place: zone, text: "kgNoDataSinceTime:17:30" });
    expect(pointStateParts({ state: "parked", silentLong: true, speedKmh: null, at }, zone, f)).toEqual({ place: zone, text: "kgNoDataSinceTime:17:30" });
  });

  it("нет свежих данных вне зон — как раньше", () => {
    expect(pointStateParts({ state: "stale", silentLong: false, speedKmh: null, at }, null, f)).toEqual({ place: null, text: "kgStateStale:17:30" });
    expect(pointStateParts({ state: "stale", silentLong: false, speedKmh: null, at: null }, null, f)).toEqual({ place: null, text: "kgStateNoFix" });
  });
});
