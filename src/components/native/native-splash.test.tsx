import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NativeSplash } from "./native-splash";

const nativePromise = vi.fn(async () => undefined);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nativePromise.mockClear();
  document.body.innerHTML = "";
});

describe("NativeSplash — заставка уходит, когда экран дорисован", () => {
  it("в браузере оболочку не трогает", () => {
    vi.useFakeTimers();
    render(<NativeSplash />);
    vi.advanceTimersByTime(5000);
    expect(nativePromise).not.toHaveBeenCalled();
  });
  it("в приложении: скелетон на экране — ждём; исчез — убираем заставку", () => {
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, isPluginAvailable: () => true, nativePromise });
    const skeleton = document.createElement("div");
    skeleton.className = "shimmer";
    document.body.appendChild(skeleton);
    render(<NativeSplash />);
    vi.advanceTimersByTime(400);
    expect(nativePromise).not.toHaveBeenCalled();
    skeleton.remove();
    vi.advanceTimersByTime(200);
    expect(nativePromise).toHaveBeenCalledWith("SplashScreen", "hide", { fadeOutDuration: 200 });
    expect(nativePromise).toHaveBeenCalledTimes(1);
  });
  it("в приложении: экран так и не дорисовался — заставку всё равно убираем, чтобы не застрять", () => {
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, isPluginAvailable: () => true, nativePromise });
    const skeleton = document.createElement("div");
    skeleton.className = "shimmer";
    document.body.appendChild(skeleton);
    render(<NativeSplash />);
    vi.advanceTimersByTime(4000);
    expect(nativePromise).toHaveBeenCalledTimes(1);
  });
  it("старая сборка без плагина заставки — ничего не зовём", () => {
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, isPluginAvailable: () => false, nativePromise });
    render(<NativeSplash />);
    vi.advanceTimersByTime(4000);
    expect(nativePromise).not.toHaveBeenCalled();
  });
});
