import { describe, expect, it } from "vitest";
import { IDENTITY, panBy, toggleZoom, ZOOM_MAX, ZOOM_TAP, zoomBy } from "./zoom";

const view = { width: 400, height: 800 };
const content = { width: 400, height: 800 };
const focal = { x: 150, y: 300 };

// Точка содержимого под точкой окна
const under = (z: { scale: number; x: number; y: number }, p: { x: number; y: number }) => ({
  x: (p.x - z.x) / z.scale,
  y: (p.y - z.y) / z.scale,
});

describe("zoomBy", () => {
  it("не выходит за максимум", () => {
    expect(zoomBy(IDENTITY, 10, focal, view, content).scale).toBe(ZOOM_MAX);
  });
  it("при уменьшении до минимума возвращает исходное положение", () => {
    const z = { scale: 2, x: -100, y: -200 };
    expect(zoomBy(z, 0.1, focal, view, content)).toEqual(IDENTITY);
  });
  it("точка под пальцем остаётся на месте", () => {
    const before = under(IDENTITY, focal);
    const z = zoomBy(IDENTITY, 2, focal, view, content);
    const after = under(z, focal);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    const z2 = zoomBy(z, 1.5, focal, view, content);
    const after2 = under(z2, focal);
    expect(after2.x).toBeCloseTo(before.x, 6);
    expect(after2.y).toBeCloseTo(before.y, 6);
  });
});

describe("toggleZoom", () => {
  it("из исходного — на ZOOM_TAP", () => {
    expect(toggleZoom(IDENTITY, focal, view, content).scale).toBe(ZOOM_TAP);
  });
  it("на высокой странице туда и обратно возвращает то же место", () => {
    const tall = { width: 400, height: 2000 };
    const start = panBy(IDENTITY, 0, -1000, view, tall);
    const f = { x: 200, y: 400 };
    const zin = toggleZoom(start, f, view, tall);
    expect(zin.scale).toBe(ZOOM_TAP);
    const back = toggleZoom(zin, f, view, tall);
    expect(back.scale).toBe(1);
    expect(back.x).toBe(0);
    expect(back.y).toBeCloseTo(-1000, 6);
  });
  it("из увеличенного — обратно", () => {
    const z = toggleZoom(IDENTITY, focal, view, content);
    expect(toggleZoom(z, focal, view, content)).toEqual(IDENTITY);
  });
});

describe("panBy", () => {
  it("не пускает край содержимого внутрь окна", () => {
    const z = { scale: 2, x: -100, y: -100 };
    const far = panBy(z, 9999, 9999, view, content);
    expect(far.x).toBe(0);
    expect(far.y).toBe(0);
    const near = panBy(z, -9999, -9999, view, content);
    expect(near.x).toBe(-400);
    expect(near.y).toBe(-800);
  });
  it("при масштабе 1 и высоком содержимом двигает только по вертикали", () => {
    const tall = { width: 400, height: 2000 };
    const z = panBy(IDENTITY, 50, -300, view, tall);
    expect(z.x).toBe(0);
    expect(z.y).toBe(-300);
    expect(panBy(IDENTITY, 0, -99999, view, tall).y).toBe(-1200);
  });
});
