import { afterEach, describe, expect, it, vi } from "vitest";
import { callNative, hasNativePlugin, isNativeApp, onNative, watchNative } from "./bridge";

afterEach(() => vi.unstubAllGlobals());

describe("мост к оболочке", () => {
  it("без window.Capacitor — не приложение, плагинов нет", async () => {
    expect(isNativeApp()).toBe(false);
    expect(hasNativePlugin("PushNotifications")).toBe(false);
    await expect(callNative("X", "y")).rejects.toThrow();
    const off = await onNative("X", "e", () => {});
    expect(() => off()).not.toThrow();
  });

  it("с оболочкой: isNativePlatform и isPluginAvailable", () => {
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      isPluginAvailable: (n: string) => n === "PushNotifications",
    });
    expect(isNativeApp()).toBe(true);
    expect(hasNativePlugin("PushNotifications")).toBe(true);
    expect(hasNativePlugin("Other")).toBe(false);
  });

  it("запасной путь: name in Plugins", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { PushNotifications: {} } });
    expect(hasNativePlugin("PushNotifications")).toBe(true);
    expect(hasNativePlugin("Other")).toBe(false);
  });

  it("callNative проксирует в nativePromise с аргументами", async () => {
    const nativePromise = vi.fn(async () => ({ ok: 1 }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    await expect(callNative("Share", "share", { title: "t" })).resolves.toEqual({ ok: 1 });
    expect(nativePromise).toHaveBeenCalledWith("Share", "share", { title: "t" });
  });

  it("onNative подписывает и отписывает", async () => {
    const remove = vi.fn();
    const addListener = vi.fn(async () => ({ remove }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { PushNotifications: { addListener } } });
    const cb = vi.fn();
    const off = await onNative("PushNotifications", "registration", cb);
    expect(addListener).toHaveBeenCalledWith("registration", cb);
    off();
    expect(remove).toHaveBeenCalled();
  });

  it("onNative: прокси в Plugins нет — берём registerPlugin оболочки", async () => {
    const remove = vi.fn();
    const addListener = vi.fn(() => ({ remove }));
    const registerPlugin = vi.fn(() => ({ addListener }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: {}, registerPlugin });
    const cb = vi.fn();
    const off = await onNative("PushNotifications", "registration", cb);
    expect(registerPlugin).toHaveBeenCalledWith("PushNotifications");
    expect(addListener).toHaveBeenCalledWith("registration", cb);
    off();
    expect(remove).toHaveBeenCalled();
  });

  it("watchNative: колбэк-метод прокси, отписка — clearWatch с id", async () => {
    const watchPosition = vi.fn(() => "cb-7");
    const nativePromise = vi.fn(async () => undefined);
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise, Plugins: { Geolocation: { watchPosition } } });
    const cb = vi.fn();
    const off = await watchNative("Geolocation", "watchPosition", { enableHighAccuracy: true }, cb);
    expect(watchPosition).toHaveBeenCalledWith({ enableHighAccuracy: true }, cb);
    off();
    off();
    expect(nativePromise).toHaveBeenCalledTimes(1);
    expect(nativePromise).toHaveBeenCalledWith("Geolocation", "clearWatch", { id: "cb-7" });
  });

  it("watchNative: прокси с core отдаёт Promise id — тоже работает", async () => {
    const watchPosition = vi.fn(async () => "cb-8");
    const nativePromise = vi.fn(async () => undefined);
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise, Plugins: { Geolocation: { watchPosition } } });
    const off = await watchNative("Geolocation", "watchPosition", {}, () => {});
    off();
    expect(nativePromise).toHaveBeenCalledWith("Geolocation", "clearWatch", { id: "cb-8" });
  });

  it("watchNative: прокси метода нет — nativeCallback моста", async () => {
    const nativeCallback = vi.fn(() => "cb-9");
    const nativePromise = vi.fn(async () => undefined);
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise, nativeCallback, Plugins: {} });
    const cb = vi.fn();
    const off = await watchNative("Geolocation", "watchPosition", { a: 1 }, cb);
    expect(nativeCallback).toHaveBeenCalledWith("Geolocation", "watchPosition", { a: 1 }, cb);
    off();
    expect(nativePromise).toHaveBeenCalledWith("Geolocation", "clearWatch", { id: "cb-9" });
  });

  it("watchNative вне приложения — пустая отписка", async () => {
    const off = await watchNative("Geolocation", "watchPosition", {}, () => {});
    expect(() => off()).not.toThrow();
  });
});
