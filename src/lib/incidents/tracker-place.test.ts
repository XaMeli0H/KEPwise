import { describe, expect, it } from "vitest";
import { livePoint, nearestTrackPoint, trackWindow } from "./tracker-place";

const pt = (fixTime: string | null, lat = 52.5, lon = 13.4) => ({ lat, lon, fixTime, speedKmh: null, courseDeg: null, ignition: null, moving: null });
const moment = Date.parse("2026-09-30T19:13:00Z");

describe("место ДТП по трекеру", () => {
  it("ближайшая ко времени точка в окне ±10 минут, со знаком разницы", () => {
    const p = nearestTrackPoint([pt("2026-09-30T19:00:00Z", 1, 1), pt("2026-09-30T19:09:00Z", 2, 2), pt("2026-09-30T19:16:30Z", 3, 3), pt(null, 4, 4)], moment);
    expect(p).toEqual({ lat: 3, lon: 3, at: "2026-09-30T19:16:30.000Z", deltaMin: 4 });
  });

  it("дальше десяти минут — «не нашлось», а не чужое место", () => {
    expect(nearestTrackPoint([pt("2026-09-30T18:50:00Z"), pt("2026-09-30T19:40:00Z")], moment)).toBeNull();
  });

  it("текущая точка годится только рядом с моментом и не 0,0", () => {
    expect(livePoint({ lat: 52.5, lon: 13.4, fixedAt: "2026-09-30T19:05:00Z" }, moment)).toMatchObject({ deltaMin: -8 });
    expect(livePoint({ lat: 52.5, lon: 13.4, fixedAt: "2026-09-30T18:40:00Z" }, moment)).toBeNull();
    expect(livePoint({ lat: 0, lon: 0, fixedAt: "2026-09-30T19:13:00Z" }, moment)).toBeNull();
    expect(livePoint({ lat: 52.5, lon: 13.4, fixedAt: null }, moment)).toBeNull();
  });

  it("окно трека не заглядывает в будущее", () => {
    expect(trackWindow(moment, moment + 3 * 60_000)).toEqual({ since: "2026-09-30T19:03:00.000Z", until: "2026-09-30T19:16:00.000Z" });
    expect(trackWindow(moment, moment - 11 * 60_000)).toBeNull();
  });
});
