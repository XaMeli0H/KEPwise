import { afterEach, describe, expect, it, vi } from "vitest";
import { isPhoneOrTablet, wantsInPageViewer } from "./where";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X900) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

function nav(userAgent: string, maxTouchPoints = 0, mobile?: boolean) {
  vi.stubGlobal("navigator", {
    userAgent,
    maxTouchPoints,
    ...(mobile === undefined ? {} : { userAgentData: { mobile } }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isPhoneOrTablet", () => {
  it("iPhone — телефон", () => {
    nav(IPHONE, 5);
    expect(isPhoneOrTablet()).toBe(true);
  });
  it("Android с Mobile — телефон", () => {
    nav(ANDROID_PHONE, 5);
    expect(isPhoneOrTablet()).toBe(true);
  });
  it("Android без Mobile — планшет", () => {
    nav(ANDROID_TABLET, 5);
    expect(isPhoneOrTablet()).toBe(true);
  });
  it("iPadOS под видом Mac с мультитачем — планшет", () => {
    nav(MAC, 5);
    expect(isPhoneOrTablet()).toBe(true);
  });
  it("Mac без касаний — ПК", () => {
    nav(MAC, 0);
    expect(isPhoneOrTablet()).toBe(false);
  });
  it("Windows Chrome с userAgentData.mobile=false — ПК", () => {
    nav(WINDOWS, 0, false);
    expect(isPhoneOrTablet()).toBe(false);
  });
  it("userAgentData.mobile=true — телефон", () => {
    nav(WINDOWS, 0, true);
    expect(isPhoneOrTablet()).toBe(true);
  });
  it("нет navigator — ПК, без исключения", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isPhoneOrTablet()).toBe(false);
  });
});

describe("wantsInPageViewer", () => {
  it("ПК внутри приложения — да", () => {
    nav(WINDOWS, 0, false);
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    expect(wantsInPageViewer()).toBe(true);
  });
  it("ПК в браузере — нет", () => {
    nav(WINDOWS, 0, false);
    expect(wantsInPageViewer()).toBe(false);
  });
});
