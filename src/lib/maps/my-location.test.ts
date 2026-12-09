import { act, renderHook } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geoPermission, getMyPosition, useGeoDenied, useMyLocation, useMyPosition } from "./my-location";

// Ввод человека — подставной: тесты сами двигают «последний ввод».
let inputAt = 0;
vi.mock("@/lib/activity/user-input", () => ({ lastUserInputAt: () => inputAt }));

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

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  inputAt = 0;
});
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

  it("явная просьба («Где я») спрашивает и после вопроса на устройстве", async () => {
    const b = stubBrowser({ perm: "prompt", fix: { lat: 1, lon: 2 } });
    localStorage.setItem("kw-geo-asked", "1");
    await expect(getMyPosition({ explicit: true })).resolves.toEqual({ lat: 1, lon: 2, accuracy: 12 });
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("нет Permissions API — тоже один вопрос на устройство", async () => {
    const b = stubBrowser({ perm: null, fix: { lat: 1, lon: 2 } });
    await expect(getMyPosition()).resolves.toEqual({ lat: 1, lon: 2, accuracy: 12 });
    await getMyPosition();
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("сайт на экране «Домой»: новый запуск (вкладка) — второй раз сам не спрашивает (09.12)", async () => {
    const b = stubBrowser({ perm: "prompt", fix: { lat: 1, lon: 2 } });
    await getMyPosition();
    sessionStorage.clear(); // новый запуск — новая вкладка
    await expect(getMyPosition()).resolves.toBeNull();
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("старая сборка приложения без плагина — браузерная ветка", async () => {
    const b = stubBrowser({ perm: "granted", fix: { lat: 3, lon: 4 } });
    const n = stubNative("granted", { plugin: false });
    await expect(getMyPosition()).resolves.toEqual({ lat: 3, lon: 4, accuracy: 12 });
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(n.nativePromise).not.toHaveBeenCalled();
  });

  it("старая сборка приложения без плагина: при входе без разрешения — не спрашиваем (WebKit спросил бы каждый запуск)", async () => {
    for (const perm of ["prompt", null] as const) {
      localStorage.clear();
      const b = stubBrowser({ perm, fix: { lat: 3, lon: 4 } });
      stubNative("granted", { plugin: false });
      await expect(getMyPosition()).resolves.toBeNull();
      expect(b.getCurrentPosition).not.toHaveBeenCalled();
    }
  });

  it("старая сборка приложения без плагина: «Где я» спросить может", async () => {
    const b = stubBrowser({ perm: "prompt", fix: { lat: 3, lon: 4 } });
    stubNative("granted", { plugin: false });
    await expect(getMyPosition({ explicit: true })).resolves.toEqual({ lat: 3, lon: 4, accuracy: 12 });
    expect(b.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("хранилище бросает — не падаем", async () => {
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

describe("useMyLocation — таймаут слежения у плагина", () => {
  const timeout = { code: "OS-PLUG-GLOC-0010", message: "Could not obtain location in time. Try with a higher timeout." };
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => vi.useRealTimers());

  it("таймаут — переподписка всегда, пауза растёт 5 → 10 → 20 → 30 с и не больше", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    renderHook(() => useMyLocation(true));
    await act(async () => {});
    expect(n.watchPosition).toHaveBeenCalledTimes(1);
    const delays = [5_000, 10_000, 20_000, 30_000, 30_000];
    for (const [i, d] of delays.entries()) {
      await act(async () => n.watchPosition.mock.calls[i][1](null, timeout));
      await act(async () => vi.advanceTimersByTime(d - 1));
      expect(n.watchPosition).toHaveBeenCalledTimes(i + 1);
      await act(async () => vi.advanceTimersByTime(1));
      expect(n.watchPosition).toHaveBeenCalledTimes(i + 2);
    }
  });

  it("новая точка сбрасывает паузу к 5 с", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    renderHook(() => useMyLocation(true));
    await act(async () => {});
    await act(async () => n.watchPosition.mock.calls[0][1](null, timeout));
    await act(async () => vi.advanceTimersByTime(5_000));
    await act(async () => n.watchPosition.mock.calls[1][1](null, timeout));
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(n.watchPosition).toHaveBeenCalledTimes(3);
    await act(async () => n.watchPosition.mock.calls[2][1]({ coords: { latitude: 1, longitude: 2, accuracy: 3 } }));
    await act(async () => n.watchPosition.mock.calls[2][1](null, timeout));
    await act(async () => vi.advanceTimersByTime(5_000));
    expect(n.watchPosition).toHaveBeenCalledTimes(4);
  });

  it("ушёл с экрана во время паузы — переподписки нет", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    const { unmount } = renderHook(() => useMyLocation(true));
    await act(async () => {});
    await act(async () => n.watchPosition.mock.calls[0][1](null, timeout));
    unmount();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(n.watchPosition).toHaveBeenCalledTimes(1);
  });

  it("другая ошибка (запрет) — без переподписки", async () => {
    stubBrowser({ perm: "prompt" });
    const n = stubNative("granted");
    renderHook(() => useMyLocation(true));
    await act(async () => {});
    await act(async () => n.watchPosition.mock.calls[0][1](null, { code: "OS-PLUG-GLOC-0003" }));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(n.watchPosition).toHaveBeenCalledTimes(1);
  });
});

describe("useMyPosition — камера по точке входа", () => {
  it("карту не трогали — камера встаёт на мне, точка есть", async () => {
    stubBrowser({ perm: "granted", fix: { lat: 48.1, lon: 11.6 } });
    const { result } = renderHook(() => useMyPosition(true));
    await act(async () => {});
    expect(result.current.fix).toEqual({ lat: 48.1, lon: 11.6, accuracy: 12 });
    expect(result.current.cameraAt).toMatchObject({ lat: 48.1, lon: 11.6 });
  });

  it("возврат к живой карте — камера стоит, где её оставили; точка есть", async () => {
    stubBrowser({ perm: "granted", fix: { lat: 48.1, lon: 11.6 } });
    const { result } = renderHook(() => useMyPosition(true, { cameraOnEntry: false }));
    await act(async () => {});
    expect(result.current.fix).toEqual({ lat: 48.1, lon: 11.6, accuracy: 12 });
    expect(result.current.cameraAt).toBeNull();
  });

  it("отметка «открыл экран» при монтировании — не ввод: камера встаёт", async () => {
    stubBrowser({ perm: "granted", fix: { lat: 48.1, lon: 11.6 } });
    const { result } = renderHook(() => {
      const r = useMyPosition(true);
      // Экран KEPgeo отмечает открытие эффектом того же входа.
      useEffectOnce(() => {
        inputAt = 5_000;
      });
      return r;
    });
    await act(async () => {});
    expect(result.current.cameraAt).not.toBeNull();
  });

  it("человек повёл карту, пока ждали точку, — камера стоит, точка есть; «Где я» двигает", async () => {
    let answer: PositionCallback | null = null;
    const b = stubBrowser({ perm: "granted" });
    b.getCurrentPosition.mockImplementation((ok: PositionCallback) => {
      answer = ok;
    });
    const { result } = renderHook(() => useMyPosition(true));
    await act(async () => {});
    inputAt = Date.now() + 1;
    await act(async () => answer!({ coords: { latitude: 50, longitude: 8, accuracy: 9 }, timestamp: 1 } as GeolocationPosition));
    expect(result.current.fix).toEqual({ lat: 50, lon: 8, accuracy: 9 });
    expect(result.current.cameraAt).toBeNull();

    b.getCurrentPosition.mockImplementation((ok: PositionCallback) =>
      ok({ coords: { latitude: 51, longitude: 9, accuracy: 9 }, timestamp: 2 } as GeolocationPosition),
    );
    let r: string | undefined;
    await act(async () => {
      r = await result.current.locate();
    });
    expect(r).toBe("ok");
    expect(result.current.cameraAt).toMatchObject({ lat: 51, lon: 9 });
  });

  it("«Где я» при запрете — denied, камера не двигается", async () => {
    stubBrowser({ perm: "denied" });
    const { result } = renderHook(() => useMyPosition(false));
    let r: string | undefined;
    await act(async () => {
      r = await result.current.locate();
    });
    expect(r).toBe("denied");
    expect(result.current.cameraAt).toBeNull();
  });
});

describe("useGeoDenied — приложение", () => {
  it("отказ в вопросе iOS — перечитываем разрешение, denied становится true", async () => {
    stubBrowser({ perm: "prompt" });
    let state = "prompt";
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      isPluginAvailable: (n: string) => n === "Geolocation",
      nativePromise: vi.fn(async (_p: string, m: string) => {
        if (m === "checkPermissions") return { location: state };
        if (m === "requestPermissions") {
          state = "denied";
          return { location: state };
        }
        throw new Error(m);
      }),
    });
    const { result } = renderHook(() => useGeoDenied(true));
    await act(async () => {});
    expect(result.current).toBe(false);
    await act(async () => {
      await expect(getMyPosition()).resolves.toBeNull();
    });
    expect(result.current).toBe(true);
  });
});

function useEffectOnce(fn: () => void) {
  // Эффект после эффекта хука — как `markUserInput` экрана при монтировании.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fn, []);
}
