import { describe, expect, it } from "vitest";
import { PHOTO_REFRESH_MARGIN_MS, compositionSig, needsFullRefresh, withRenderedPhotos } from "./kepgeo-live";
import type { MapPoint, MapVehicle } from "./map";

const NOW = Date.parse("2026-10-16T10:00:00Z");
const MIN = 60_000;

describe("needsFullRefresh — когда опросу мало, нужен рендер страницы", () => {
  it("та же подпись и фото свежие — не нужен", () => {
    expect(needsFullRefresh({ compositionSig: "a", photosExpireAt: NOW + 50 * MIN }, { compositionSig: "a" }, NOW)).toBe(false);
  });
  it("фото нет вовсе — не нужен", () => {
    expect(needsFullRefresh({ compositionSig: "a", photosExpireAt: null }, { compositionSig: "a" }, NOW)).toBe(false);
  });
  it("подпись состава другая — нужен", () => {
    expect(needsFullRefresh({ compositionSig: "a", photosExpireAt: null }, { compositionSig: "b" }, NOW)).toBe(true);
  });
  it("ссылки фото истекают через 9 минут — нужен", () => {
    expect(needsFullRefresh({ compositionSig: "a", photosExpireAt: NOW + 9 * MIN }, { compositionSig: "a" }, NOW)).toBe(true);
  });
  it("ровно на границе запаса — ещё не нужен", () => {
    expect(needsFullRefresh({ compositionSig: "a", photosExpireAt: NOW + PHOTO_REFRESH_MARGIN_MS }, { compositionSig: "a" }, NOW)).toBe(false);
  });
});

const point = (over: Partial<MapPoint> = {}): MapPoint => ({
  vehicleId: "v1",
  externalId: "veh_1",
  plate: "B-KP 1",
  fleetNumber: "01",
  driverName: "Anna",
  driverPhotoPath: null,
  driverPhotoUrl: null,
  lat: 52.5,
  lon: 13.4,
  courseDeg: null,
  speedKmh: null,
  state: "parked",
  silentLong: false,
  at: "2026-10-16T09:00:00Z",
  ageMin: 60,
  unmatched: null,
  ignition: false,
  telemetry: {
    relay: null,
    powerV: null,
    fuelPercent: null,
    chargePercent: null,
    charging: null,
    online: null,
    lastUpdateAt: null,
    odometerKm: null,
    blockedByScheduleAt: null,
    can: null,
  },
  ...over,
});
const vehicle = (over: Partial<MapVehicle> = {}): MapVehicle => ({
  id: "v1",
  plate_number: "B-KP 1",
  fleet_number: "01",
  driver_name: "Anna",
  driver_photo_path: null,
  is_archived: false,
  ...over,
});

describe("compositionSig — состав, а не позиции", () => {
  const base = compositionSig([point()], [vehicle()]);
  it("сдвиг, скорость и давность подпись не меняют", () => {
    expect(compositionSig([point({ lat: 48.1, lon: 11.5, speedKmh: 80, state: "moving", ageMin: 0 })], [vehicle()])).toBe(base);
  });
  it("порядок строк не важен", () => {
    const a = compositionSig([point(), point({ externalId: "veh_2", vehicleId: null, unmatched: "unknown" })], [vehicle(), vehicle({ id: "v2" })]);
    const b = compositionSig([point({ externalId: "veh_2", vehicleId: null, unmatched: "unknown" }), point()], [vehicle({ id: "v2" }), vehicle()]);
    expect(a).toBe(b);
  });
  it("другой водитель, фото, новая точка, архив — подпись другая", () => {
    expect(compositionSig([point()], [vehicle({ driver_name: "Bernd" })])).not.toBe(base);
    expect(compositionSig([point()], [vehicle({ driver_photo_path: "org/employees/e1/p.jpg" })])).not.toBe(base);
    expect(compositionSig([point(), point({ externalId: "veh_2" })], [vehicle()])).not.toBe(base);
    expect(compositionSig([point()], [vehicle({ is_archived: true })])).not.toBe(base);
    expect(compositionSig([point({ vehicleId: null, unmatched: "unknown" })], [vehicle()])).not.toBe(base);
  });
});

describe("withRenderedPhotos — фото из последнего рендера", () => {
  const rendered = [point({ driverPhotoPath: "p/a.jpg", driverPhotoUrl: "https://signed/a" })];
  it("путь, подписанный страницей, получает её ссылку", () => {
    const [p] = withRenderedPhotos([point({ driverPhotoPath: "p/a.jpg", lat: 1 })], rendered);
    expect(p).toMatchObject({ driverPhotoPath: "p/a.jpg", driverPhotoUrl: "https://signed/a", lat: 1 });
  });
  it("путь, которого страница не подписала, — без фото и без пути", () => {
    const [p] = withRenderedPhotos([point({ driverPhotoPath: "p/b.jpg" })], rendered);
    expect(p).toMatchObject({ driverPhotoPath: null, driverPhotoUrl: null });
  });
});
