import { afterEach, describe, expect, it, vi } from "vitest";
import { callNative, hasNativePlugin, isNativeApp, onNative } from "./bridge";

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
});
