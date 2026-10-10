import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTH_USER_TIMEOUT_MS, isAuthUserCheck, makeTimedFetch, timedFetch } from "./timed-fetch";

const BASE = "https://abc.supabase.co";

describe("isAuthUserCheck", () => {
  it("таймаут — только проверке входа", () => {
    expect(isAuthUserCheck(`${BASE}/auth/v1/user`, "GET")).toBe(true);
    expect(isAuthUserCheck(`${BASE}/auth/v1/user`, undefined)).toBe(true);
  });
  it("данные, обновление токена и запись — без таймаута", () => {
    expect(isAuthUserCheck(`${BASE}/rest/v1/employees?select=*`, "GET")).toBe(false);
    expect(isAuthUserCheck(`${BASE}/auth/v1/token?grant_type=refresh_token`, "POST")).toBe(false);
    expect(isAuthUserCheck(`${BASE}/auth/v1/user`, "PUT")).toBe(false);
    expect(isAuthUserCheck("не адрес", "GET")).toBe(false);
  });
});

describe("timedFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("проверке входа даёт сигнал отмены, данным — оставляет как было", async () => {
    const calls: (RequestInit | undefined)[] = [];
    vi.stubGlobal("fetch", (_: unknown, init?: RequestInit) => {
      calls.push(init);
      return Promise.resolve(new Response("{}"));
    });
    await timedFetch(`${BASE}/auth/v1/user`, { method: "GET" });
    await timedFetch(`${BASE}/rest/v1/vehicles`, { method: "GET" });
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[1]?.signal).toBeUndefined();
  });

  it("повисший сервер входа — отказ через таймаут, а не вечное ожидание", async () => {
    vi.stubGlobal("fetch", (_: unknown, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
    );
    // Срок короче боевого (AbortSignal.timeout не подчиняется поддельным таймерам).
    expect(AUTH_USER_TIMEOUT_MS).toBe(5000);
    const e = await makeTimedFetch(20)(`${BASE}/auth/v1/user`).catch((err: unknown) => err);
    expect((e as Error).name).toBe("TimeoutError");
  });
});
