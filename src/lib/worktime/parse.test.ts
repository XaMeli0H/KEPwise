import { describe, expect, it } from "vitest";
import { formatMinutes, parseClock, parseDuration, parsePause, resolveAmbiguous } from "./parse";

describe("parseClock", () => {
  it.each([
    ["5", "05:00"],
    ["05", "05:00"],
    ["14", "14:00"],
    ["5:00", "05:00"],
    ["5.00", "05:00"],
    ["5,00", "05:00"],
    ["5:000", "05:00"],
    ["5:300", "05:30"],
    ["530", "05:30"],
    ["1430", "14:30"],
    ["0530", "05:30"],
    ["6.30", "06:30"],
    ["16,30", "16:30"],
    [" 14:00 ", "14:00"],
    ["5:", "05:00"],
    ["23:59", "23:59"],
    ["0:00", "00:00"],
  ])("%j -> %j", (raw, value) => {
    expect(parseClock(raw)).toEqual({ ok: true, value });
  });

  it.each([["", "empty"], ["   ", "empty"]])("%j is empty", (raw) => {
    expect(parseClock(raw)).toEqual({ ok: false, reason: "empty" });
  });

  it.each(["24:00", "25:00", "24", "2400", "14:75", "abc", "5:3", "5:0001", "12345", "-5", "5:30:00", "5,,30", ":30"])(
    "%j is invalid",
    (raw) => {
      expect(parseClock(raw)).toEqual({ ok: false, reason: "invalid" });
    },
  );
});

describe("parsePause", () => {
  it.each([
    ["1", 60],
    ["0", 0],
    ["1:00", 60],
    ["0,45", 45],
    ["0.45", 45],
    ["0:45", 45],
    ["0:50", 50],
    ["1:25", 85],
    ["45", 45],
    ["30", 30],
    ["10", 10],
    ["180", 180],
    ["0:000", 0],
    ["1,75", 105],
    [" 0,45 ", 45],
    ["1.", 60],
  ])("%j -> %i min", (raw, value) => {
    expect(parsePause(raw)).toEqual({ ok: true, value });
  });

  it.each([
    ["0,5", [30, 50]],
    ["1,5", [90, 110]],
    ["0.5", [30, 50]],
    ["0,50", [30, 50]],
    ["0.50", [30, 50]],
    ["1,50", [90, 110]],
    ["0,25", [15, 25]],
    ["1.25", [75, 85]],
    ["0,500", [30, 50]],
  ])("%j is ambiguous %j", (raw, options) => {
    expect(parsePause(raw)).toEqual({ ok: false, reason: "ambiguous", options });
  });

  it("0,0 is not ambiguous (both readings equal)", () => {
    expect(parsePause("0,0")).toEqual({ ok: true, value: 0 });
  });

  it("empty", () => {
    expect(parsePause("")).toEqual({ ok: false, reason: "empty" });
  });

  it.each(["800", "181", "abc", "0,456", "-1"])("%j is invalid", (raw) => {
    expect(parsePause(raw)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("parseDuration", () => {
  it.each([
    ["8", 480],
    ["8:30", 510],
    ["8,30", 510],
    ["8.30", 510],
    ["8:000", 480],
    ["163,75", 9825],
    ["10.", 600],
    ["179", 10740],
    ["0:45", 45],
    ["23,59", 23 * 60 + 59],
    ["161,00", 9660],
    [" 8,30 ", 510],
    ["8,75", 525],
    // Двоеточие — всегда ч:мм: сохранённая сумма не спрашивает заново.
    ["163:45", 9825],
    ["79:10", 4750],
    ["161:30", 9690],
  ])("%j -> %i min", (raw, value) => {
    expect(parseDuration(raw)).toEqual({ ok: true, value });
  });

  it.each([
    ["8,3", [498, 510]],
    ["8.3", [498, 510]],
    ["161,30", [9678, 9690]],
    ["163,50", [9810, 9830]],
  ])("%j is ambiguous %j", (raw, options) => {
    expect(parseDuration(raw)).toEqual({ ok: false, reason: "ambiguous", options });
  });

  it("empty", () => {
    expect(parseDuration(" ")).toEqual({ ok: false, reason: "empty" });
  });

  it.each(["abc", "8,300x", "1000", "8:30:15", "-3"])("%j is invalid", (raw) => {
    expect(parseDuration(raw)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("resolveAmbiguous", () => {
  it("picks the option equal to expected", () => {
    expect(resolveAmbiguous(parseDuration("8,3"), 510)).toEqual({ ok: true, value: 510 });
    expect(resolveAmbiguous(parseDuration("161,30"), 9690)).toEqual({ ok: true, value: 9690 });
    expect(resolveAmbiguous(parseDuration("8,3"), 498)).toEqual({ ok: true, value: 498 });
  });

  it("stays ambiguous when expected is null", () => {
    const p = parseDuration("8,3");
    expect(resolveAmbiguous(p, null)).toEqual(p);
  });

  it("stays ambiguous when expected matches no option", () => {
    const p = parseDuration("8,3");
    expect(resolveAmbiguous(p, 500)).toEqual(p);
  });

  it("passes ok and non-ambiguous failures through unchanged", () => {
    const ok = parseDuration("8:30");
    expect(resolveAmbiguous(ok, 999)).toBe(ok);
    const invalid = parseDuration("abc");
    expect(resolveAmbiguous(invalid, 510)).toBe(invalid);
    const empty = parseDuration("");
    expect(resolveAmbiguous(empty, 510)).toBe(empty);
  });
});

describe("formatMinutes", () => {
  it.each([
    [480, "8:00"],
    [510, "8:30"],
    [9825, "163:45"],
    [45, "0:45"],
    [0, "0:00"],
    [65, "1:05"],
  ])("%i -> %j", (min, text) => {
    expect(formatMinutes(min)).toBe(text);
  });
});
