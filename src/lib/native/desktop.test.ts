import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopAppVersion, isDesktopApp, isDesktopAppClient } from "./desktop";

const SHELL =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0 KEPwiseDesktop/1.0.0";
const EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("приложение KEPwise для Windows по user agent", () => {
  it("узнаёт оболочку по метке", () => {
    expect(isDesktopApp(SHELL)).toBe(true);
    expect(desktopAppVersion(SHELL)).toBe("1.0.0");
    expect(desktopAppVersion("Mozilla/5.0 Edg/130 KEPwiseDesktop/1.2.3")).toBe("1.2.3");
  });
  it("браузер — не оболочка", () => {
    expect(isDesktopApp(EDGE)).toBe(false);
    expect(isDesktopApp(null)).toBe(false);
    expect(isDesktopApp(undefined)).toBe(false);
    expect(isDesktopApp("")).toBe(false);
    expect(desktopAppVersion(EDGE)).toBeNull();
    expect(desktopAppVersion(null)).toBeNull();
  });
  it("метка без пробела перед ней — не наша", () => {
    expect(isDesktopApp("FakeKEPwiseDesktop/1.0.0")).toBe(false);
  });
  it("в браузере читает navigator.userAgent", () => {
    vi.stubGlobal("navigator", { userAgent: SHELL });
    expect(isDesktopAppClient()).toBe(true);
    vi.stubGlobal("navigator", { userAgent: EDGE });
    expect(isDesktopAppClient()).toBe(false);
  });
  it("на сервере без navigator — false", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isDesktopAppClient()).toBe(false);
  });
});
