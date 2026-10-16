import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapkitAuthError, getMapkitToken, invalidateMapkitToken, mapkitAuthorizationSource, resetMapkitTokenCache } from "./mapkit-token-cache";

const jwt = (expMs: number) =>
  `h.${Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000) })).toString("base64url")}.s`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-16T10:00:00Z"));
  resetMapkitTokenCache();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const okFetch = (token: string) => vi.fn(async () => new Response(token, { status: 200 }));

describe("getMapkitToken", () => {
  it("второй вызов в пределах срока не ходит в сеть", async () => {
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    const a = await getMapkitToken();
    const b = await getMapkitToken();
    expect(b).toBe(a);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("за минуту до exp токен уже считается истёкшим", async () => {
    const f = okFetch(jwt(Date.now() + 10 * 60_000));
    vi.stubGlobal("fetch", f);
    await getMapkitToken();
    vi.setSystemTime(Date.now() + 9 * 60_000 - 1_000); // exp − 60 с ещё не наступило
    await getMapkitToken();
    expect(f).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 2_000); // перешли exp − 60 с
    await getMapkitToken();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("параллельные вызовы делят один запрос", async () => {
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    await Promise.all([getMapkitToken(), getMapkitToken()]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("403 и 401 — MapkitAuthError, ровно один запрос без повторов", async () => {
    for (const status of [403, 401]) {
      resetMapkitTokenCache();
      const f = vi.fn(async () => new Response("no", { status }));
      vi.stubGlobal("fetch", f);
      await expect(getMapkitToken()).rejects.toBeInstanceOf(MapkitAuthError);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("сбой сети — повтор с паузой", async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(new Response(jwt(Date.now() + 30 * 60_000), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const p = getMapkitToken();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toContain(".");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("sessionStorage бросает — работает из памяти", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    await getMapkitToken();
    await getMapkitToken();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("токен из sessionStorage той же вкладки берётся без сети", async () => {
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    const t = await getMapkitToken();
    // «перезагрузка модуля»: память пуста, хранилище осталось
    const stored = sessionStorage.getItem("kw-mapkit-token");
    resetMapkitTokenCache();
    sessionStorage.setItem("kw-mapkit-token", stored!);
    expect(await getMapkitToken()).toBe(t);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("invalidateMapkitToken: следующий вызов снова идёт в сеть", async () => {
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    await getMapkitToken();
    invalidateMapkitToken();
    expect(sessionStorage.getItem("kw-mapkit-token")).toBeNull();
    await getMapkitToken();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("invalidate, пока запрос летит: его ответ не возвращается в кеш", async () => {
    let release!: (r: Response) => void;
    const f = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((r) => (release = r)))
      .mockImplementation(async () => new Response(jwt(Date.now() + 30 * 60_000) + "new", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const old = getMapkitToken();
    invalidateMapkitToken();
    release(new Response(jwt(Date.now() + 30 * 60_000) + "old", { status: 200 }));
    await expect(old).resolves.toMatch(/old$/);
    expect(sessionStorage.getItem("kw-mapkit-token")).toBeNull();
    await expect(getMapkitToken()).resolves.toMatch(/new$/);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe("mapkitAuthorizationSource", () => {
  it("первый вызов — из кеша, второй — забывает кеш и идёт за свежим", async () => {
    const f = okFetch(jwt(Date.now() + 30 * 60_000));
    vi.stubGlobal("fetch", f);
    await getMapkitToken(); // токен уже в кеше (предзагрузка)
    const next = mapkitAuthorizationSource();
    await next();
    expect(f).toHaveBeenCalledTimes(1);
    await next();
    expect(f).toHaveBeenCalledTimes(2);
  });
});
