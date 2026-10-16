import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geoPermission, getMyPosition, useMyLocation } from "./my-location";

type PermState = "granted" | "denied" | "prompt";

function stubBrowser(opts: { perm?: PermState | null; fix?: { lat: number; lon: number } | "fail" }) {
  const getCurrentPosition = vi.fn((ok: PositionCallback, fail?: PositionErrorCallback | null) => {
    if (opts.fix === "fail" || !opts.fix) fail?.({ code: 1 } as GeolocationPositionError);
    else ok({ coords: { latitude: opts.fix.lat, longitude: opts.fix.lon, accuracy: 12 }, timestamp: 1 } as GeolocationPosition);
  });
  const watchPosition = vi.fn(() => 7);
  const clearWatch = vi.fn();
  Object.defineProperty(navigator, "geolocation", {
    value: { getCurrentPosition, watchPosition, clearWatch },
    configurable: true,
  });
  const query = vi.fn(async () => ({ state: opts.perm }));
  Object.defineProperty(navigator, "permissions", {
    value: opts.perm === null ? undefined : { query },
    configurable: true,
  });
  return { getCurrentPosition, watchPosition, clearWatch, query };
}

function stubNative(location: string, opts: { plugin?: boolean } = {}) {
  const calls: Array<{ plugin: string; method: string; options?: object }> = [];
  let state = location;
  const nativePromise = vi.fn(async (plugin: string, method: string, options?: object) => {
    calls.push({ plugin, method, options });
    if (method === "checkPermissions") return { location: state };
    if (method === "requestPermissions") {
      state = "granted";
      return { location: state };
    }
    if (method === "getCurrentPosition") return { coords: { latitude: 52.5, longitude: 13.4, accuracy: 5 }, timestamp: 1 };
    if (method === "clearWatch") return undefined;
    throw new Error("unexpected " + method);
  });
  const watchPosition = vi.fn<(o: object, cb: (d: unknown, e?: unknown) => void) => string>(() => "cb-42");
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (n: string) => opts.plugin !== false && n === "Geolocation",
    nativePromise,
    Plugins: opts.plugin === false ? {} : { Geolocation: { watchPosition } },
  });
  return { calls, nativePromise, watchPosition };
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getMyPosition — приложение с плагином", () => {
  it("granted — позиция без вопроса", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    await expect(getMyPosition()).resolves.toEqual({ lat: 52.5, lon: 13.4, accuracy: 5 });
    expect(n.calls.map((c) => c.method)).toEqual(["checkPermissions", "getCurrentPosition"]);
  });

  it("prompt — ровно один requestPermissions", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("prompt");
    await expect(getMyPosition()).resolves.toEqual({ lat: 52.5, lon: 13.4, accuracy: 5 });
    expect(n.calls.filter((c) => c.method === "requestPermissions")).toHaveLength(1);
  });

  it("prompt-with-rationale — тоже вопрос", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("prompt-with-rationale");
    await getMyPosition();
    expect(n.calls.filter((c) => c.method === "requestPermissions")).toHaveLength(1);
  });

  it("denied — null, ни вопроса, ни позиции", async () => {
    const b = stubBrowser({ perm: "prompt", fix: { lat: 1, lon: 2 } });
    const n = stubNative("denied");
    await expect(getMyPosition()).resolves.toBeNull();
    expect(n.calls.map((c) => c.method)).toEqual(["checkPermissions"]);
    expect(b.getCurrentPosition).not.toHaveBeenCalled();
  });

  it("службы геолокации выключены (checkPermissions отказывает) — null", async () => {
    stubBrowser({ perm: "prompt" });
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      nativePromise: vi.fn(async () => {
        throw new Error("Location services are not enabled");
      }),
    });
    await expect(getMyPosition()).resolves.toBeNull();
  });

  it("браузерный навигатор в приложении с плагином не трогается", async () => {
    const b = stubBrowser({ perm: "granted", fix: { lat: 1, lon: 2 } });
    stubNative("granted");
    await getMyPosition();
    expect(b.getCurrentPosition).not.toHaveBeenCalled();
  });
});

describe("getMyPosition — браузер", () => {
  it("granted — позиция", async () => {
    stubBrowser({ perm: "granted", fix: { lat: 48.1, lon: 11.6 } });
    await expect(getMyPosition()).resolves.toEqual({ lat: 48.1, lon: 11.6, accuracy: 12 });
  });

  it("prompt — спрашиваем один раз во вкладке, второй вход — без вопроса", async () => {
    const b = stubBrowser({ perm: "prompt", fix: "fail" });
    await expect(getMyPosition()).resolves.toBeNull();
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
    await expect(getMyPosition()).resolves.toBeNull();
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("denied — null без вопроса", async () => {
    const b = stubBrowser({ perm: "denied", fix: { lat: 1, lon: 2 } });
    await expect(getMyPosition()).resolves.toBeNull();
    expect(b.getCurrentPosition).not.toHaveBeenCalled();
  });

  it("явная просьба («Где я») спрашивает и после вопроса во вкладке", async () => {
    const b = stubBrowser({ perm: "prompt", fix: { lat: 1, lon: 2 } });
    sessionStorage.setItem("kw-geo-asked", "1");
    await expect(getMyPosition({ explicit: true })).resolves.toEqual({ lat: 1, lon: 2, accuracy: 12 });
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("нет Permissions API — тоже один вопрос на вкладку", async () => {
    const b = stubBrowser({ perm: null, fix: { lat: 1, lon: 2 } });
    await expect(getMyPosition()).resolves.toEqual({ lat: 1, lon: 2, accuracy: 12 });
    await getMyPosition();
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("старая сборка приложения без плагина — браузерная ветка", async () => {
    const b = stubBrowser({ perm: "granted", fix: { lat: 3, lon: 4 } });
    const n = stubNative("granted", { plugin: false });
    await expect(getMyPosition()).resolves.toEqual({ lat: 3, lon: 4, accuracy: 12 });
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(n.nativePromise).not.toHaveBeenCalled();
  });

  it("sessionStorage бросает — не падаем", async () => {
    stubBrowser({ perm: "prompt", fix: { lat: 1, lon: 2 } });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await expect(getMyPosition()).resolves.toEqual({ lat: 1, lon: 2, accuracy: 12 });
  });
});

describe("geoPermission", () => {
  it("приложение — из плагина", async () => {
    stubBrowser({ perm: "granted" });
    stubNative("denied");
    await expect(geoPermission()).resolves.toBe("denied");
  });

  it("браузер — из Permissions API, нет API — unknown", async () => {
    stubBrowser({ perm: "denied" });
    await expect(geoPermission()).resolves.toBe("denied");
    stubBrowser({ perm: null });
    await expect(geoPermission()).resolves.toBe("unknown");
  });
});

describe("useMyLocation", () => {
  it("неактивно — подписки нет", () => {
    const b = stubBrowser({ perm: "granted" });
    renderHook(() => useMyLocation(false));
    expect(b.watchPosition).not.toHaveBeenCalled();
  });

  it("браузер: следит, переход в false — отписка", () => {
    const b = stubBrowser({ perm: "granted" });
    const { result, rerender } = renderHook(({ on }) => useMyLocation(on), { initialProps: { on: true } });
    expect(b.watchPosition).toHaveBeenCalledTimes(1);
    const cb = (b.watchPosition.mock.calls[0] as unknown as [PositionCallback])[0];
    act(() => cb({ coords: { latitude: 50, longitude: 8, accuracy: 30 }, timestamp: 2 } as GeolocationPosition));
    expect(result.current).toEqual({ lat: 50, lon: 8, accuracy: 30 });
    rerender({ on: false });
    expect(b.clearWatch).toHaveBeenCalledWith(7);
  });

  it("приложение: watchPosition плагина, отписка — clearWatch с id", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    const { result, rerender } = renderHook(({ on }) => useMyLocation(on), { initialProps: { on: true } });
    await act(async () => {});
    expect(n.watchPosition).toHaveBeenCalledTimes(1);
    const cb = n.watchPosition.mock.calls[0][1];
    act(() => cb({ coords: { latitude: 51, longitude: 9, accuracy: 4 }, timestamp: 3 }));
    expect(result.current).toEqual({ lat: 51, lon: 9, accuracy: 4 });
    act(() => cb(null, { message: "denied" }));
    expect(result.current).toEqual({ lat: 51, lon: 9, accuracy: 4 });
    rerender({ on: false });
    await act(async () => {});
    expect(n.calls).toContainEqual({ plugin: "Geolocation", method: "clearWatch", options: { id: "cb-42" } });
  });

  it("приложение: ушли раньше, чем пришёл id подписки, — отписка всё равно", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    const { unmount } = renderHook(() => useMyLocation(true));
    unmount();
    await act(async () => {});
    expect(n.calls).toContainEqual({ plugin: "Geolocation", method: "clearWatch", options: { id: "cb-42" } });
  });
});
