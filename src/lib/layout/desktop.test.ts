import { describe, expect, it } from "vitest";
import {
  DESKTOP_MIN_WIDTH,
  DESKTOP_QUERY,
  ROOT_PATHS,
  canGoBackFrom,
  isMobileDevice,
  isWidePage,
  splitSectionOf,
} from "./desktop";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const IPAD_DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

describe("константы", () => {
  it("порог и запрос согласованы", () => {
    expect(DESKTOP_MIN_WIDTH).toBe(1024);
    expect(DESKTOP_QUERY).toBe("(min-width: 1024px)");
    expect(ROOT_PATHS.has("/employees")).toBe(true);
  });
});

describe("canGoBackFrom", () => {
  it("корневой раздел — без «назад», вложенная страница — с ним", () => {
    expect(canGoBackFrom("/employees", true)).toBe(false);
    expect(canGoBackFrom("/employees/abc", true)).toBe(true);
  });
  it("/workshop без права на мастерскую — «назад» нужен", () => {
    expect(canGoBackFrom("/workshop", false)).toBe(true);
    expect(canGoBackFrom("/workshop", true)).toBe(false);
  });
});

describe("splitSectionOf", () => {
  it("сотрудники и всё под ними", () => {
    expect(splitSectionOf("/employees")).toBe("employees");
    expect(splitSectionOf("/employees/new")).toBe("employees");
    expect(splitSectionOf("/employees/x/y")).toBe("employees");
  });
  it("автопарк, кроме /fleet/usage", () => {
    expect(splitSectionOf("/fleet")).toBe("fleet");
    expect(splitSectionOf("/fleet/abc/damage")).toBe("fleet");
    expect(splitSectionOf("/fleet/usage")).toBeNull();
    expect(splitSectionOf("/fleet/usage/2026")).toBeNull();
  });
  it("остальное — null", () => {
    expect(splitSectionOf("/fleetx")).toBeNull();
    expect(splitSectionOf("/employees-foo")).toBeNull();
    expect(splitSectionOf("/tools")).toBeNull();
  });
});

describe("isWidePage", () => {
  it("/fleet/usage и всё под ним", () => {
    expect(isWidePage("/fleet/usage")).toBe(true);
    expect(isWidePage("/fleet/usage/2026")).toBe(true);
  });
  it("остальное — нет", () => {
    expect(isWidePage("/fleet")).toBe(false);
    expect(isWidePage("/fleet/abc")).toBe(false);
    expect(isWidePage("/fleet/usagex")).toBe(false);
  });
});

describe("isMobileDevice", () => {
  it("Client Hint важнее UA", () => {
    expect(isMobileDevice({ chUaMobile: "?1", userAgent: null })).toBe(true);
    expect(isMobileDevice({ chUaMobile: "?0", userAgent: IPHONE })).toBe(false);
  });
  it("без Client Hint — по UA", () => {
    expect(isMobileDevice({ chUaMobile: null, userAgent: IPHONE })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: ANDROID_PHONE })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: ANDROID_TABLET })).toBe(false);
    expect(isMobileDevice({ chUaMobile: null, userAgent: IPAD_DESKTOP_UA })).toBe(false);
  });
  it("нет данных — считаем ПК", () => {
    expect(isMobileDevice({ chUaMobile: null, userAgent: null })).toBe(false);
  });
});
