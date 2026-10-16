import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLastRegions, readLastRegion, writeLastRegion } from "./last-region";

const r = { lat: 52.5, lon: 13.4, latDelta: 0.05, lonDelta: 0.08 };

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("last-region", () => {
  it("свой человек в своей фирме — регион возвращается", () => {
    writeLastRegion("u1", "o1", r);
    expect(readLastRegion("u1", "o1")).toEqual(r);
    expect(localStorage.getItem("kw-kepgeo-region:u1:o1")).not.toBeNull();
  });

  it("чужой человек или другая фирма — null", () => {
    writeLastRegion("u1", "o1", r);
    expect(readLastRegion("u2", "o1")).toBeNull();
    expect(readLastRegion("u1", "o2")).toBeNull();
  });

  it("старше 24 часов — null", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-16T08:00:00Z"));
    writeLastRegion("u1", "o1", r);
    vi.setSystemTime(new Date("2026-10-17T07:59:00Z"));
    expect(readLastRegion("u1", "o1")).toEqual(r);
    vi.setSystemTime(new Date("2026-10-17T09:00:00Z"));
    expect(readLastRegion("u1", "o1")).toBeNull();
  });

  it("испорченная запись — null", () => {
    localStorage.setItem("kw-kepgeo-region:u1:o1", "{oops");
    expect(readLastRegion("u1", "o1")).toBeNull();
    localStorage.setItem("kw-kepgeo-region:u1:o1", JSON.stringify({ at: Date.now(), r: { lat: "x" } }));
    expect(readLastRegion("u1", "o1")).toBeNull();
  });

  it("хранилище бросает (приватный режим) — null и без исключений", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => writeLastRegion("u1", "o1", r)).not.toThrow();
    expect(readLastRegion("u1", "o1")).toBeNull();
    expect(() => clearLastRegions()).not.toThrow();
  });

  it("выход стирает регионы всех людей и фирм, чужие ключи не трогает", () => {
    writeLastRegion("u1", "o1", r);
    writeLastRegion("u2", "o2", r);
    localStorage.setItem("kepgeo.sheet.v1", "x");
    clearLastRegions();
    expect(readLastRegion("u1", "o1")).toBeNull();
    expect(readLastRegion("u2", "o2")).toBeNull();
    expect(localStorage.getItem("kepgeo.sheet.v1")).toBe("x");
  });
});
