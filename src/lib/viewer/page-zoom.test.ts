// Страница, увеличенная щипком Safari (QA U2): жест увеличения гасим, только пока страница в 1,
// а свайп от края меряем по экрану, а не по раскладке.
import { afterEach, describe, expect, it } from "vitest";
import { pageAtRest, screenX, stopPageZoom } from "./page-zoom";

function zoomPage(scale: number, offsetLeft = 0) {
  Object.defineProperty(window, "visualViewport", { configurable: true, value: { scale, offsetLeft } });
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).visualViewport;
});

describe("page-zoom", () => {
  it("без visualViewport — как не увеличена; clientX как есть", () => {
    expect(pageAtRest()).toBe(true);
    expect(screenX(30)).toBe(30);
  });

  it("в 1 (и с округлением) — жест гасится", () => {
    zoomPage(1.005);
    const e = new Event("gesturestart", { cancelable: true });
    stopPageZoom(e);
    expect(pageAtRest()).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it("увеличена — жест не гасится: страницу можно вернуть к 1", () => {
    zoomPage(2);
    const e = new Event("gesturechange", { cancelable: true });
    stopPageZoom(e);
    expect(pageAtRest()).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it("точка касания — в координатах экрана: (clientX − offsetLeft) × scale", () => {
    zoomPage(2, 100);
    expect(screenX(100)).toBe(0);
    expect(screenX(112)).toBe(24);
    expect(screenX(150)).toBe(100);
  });
});
