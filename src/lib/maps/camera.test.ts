import { describe, expect, it } from "vitest";
import { boundsOf, paddedSpanScale, regionAt, regionContains, regionFit, sheetInset, zoomOf } from "./camera";

const box = { w: 400, h: 800 };
const berlin = { lat: 52.52, lon: 13.405 };

describe("camera", () => {
  it("масштаб туда и обратно сходится", () => {
    for (const z of [10, 13, 15, 16]) expect(zoomOf(regionAt(berlin, z, box), box)).toBeCloseTo(z, 6);
  });

  it("без отступов точка в центре окна", () => {
    const r = regionAt(berlin, 15, box);
    expect(r.lat).toBeCloseTo(berlin.lat, 9);
    expect(r.lon).toBeCloseTo(berlin.lon, 9);
  });

  it("шторка снизу: центр окна южнее точки на четверть окна при шторке в половину", () => {
    const r = regionAt(berlin, 15, box, { top: 0, right: 0, bottom: 400, left: 0 });
    // Видимая часть — верхняя половина; её центр на 1/4 высоты выше центра окна.
    expect(r.lat).toBeCloseTo(berlin.lat - r.latDelta / 4, 9);
    expect(regionContains(r, berlin)).toBe(true);
  });

  it("уместить: все точки в видимой части, не ближе maxZoom", () => {
    const pts = [
      { lat: 52.5, lon: 13.3 },
      { lat: 52.55, lon: 13.5 },
    ];
    const pad = { top: 90, right: 40, bottom: 300, left: 40 };
    const r = regionFit(boundsOf(pts)!, box, pad, 14);
    for (const p of pts) expect(regionContains(r, p)).toBe(true);
    expect(zoomOf(r, box)).toBeLessThanOrEqual(14);
  });

  it("одна точка — масштаб maxZoom", () => {
    const r = regionFit(boundsOf([berlin])!, box, { top: 0, right: 0, bottom: 0, left: 0 }, 14);
    expect(zoomOf(r, box)).toBeCloseTo(14, 6);
  });

  it("пустой набор — нет границ", () => {
    expect(boundsOf([])).toBeNull();
  });

  it("шторка во весь экран — отступ не больше 70 %", () => {
    expect(sheetInset(800, 790)).toBe(560);
    expect(sheetInset(800, -5)).toBe(0);
  });

  it("поворот экрана со шторкой: масштаб сохраняется, а не «взрывается»", () => {
    // Портрет: карта 844, шторка 422 — видно 422 px. Альбомная: карта 390,
    // та же шторка упирается в 70 % — отступ 273, видно 117 px.
    const before = 844 - sheetInset(844, 422);
    const next = sheetInset(390, 422);
    expect(next).toBe(273);
    const scale = paddedSpanScale(390 - next, before);
    expect(scale).toBeCloseTo(117 / 422, 6);
    // Прежняя формула (h − next) / (h − prev) давала 117 / max(1, 390 − 422) = 117.
    expect(scale).toBeLessThan(1);
  });

  it("высоты 0 и меньше — без деления на ноль", () => {
    expect(paddedSpanScale(0, 0)).toBe(1);
    expect(paddedSpanScale(200, -10)).toBe(200);
  });
});
