import { describe, expect, it } from "vitest";
import type { OdometerPrefill } from "./odometer-prefill";
import { filledFlag, initialOdometerValue, trackerNoteState } from "./tracker-note";

const NOW = Date.parse("2026-10-17T12:00:00Z");
const fresh = (decision: OdometerPrefill["decision"] = "fill"): OdometerPrefill => ({
  km: 120500,
  at: "2026-10-17T11:30:00Z",
  token: "t",
  decision,
});
const stale = (): OdometerPrefill => ({ ...fresh(), at: "2026-10-16T18:10:00Z" });
const T = "2026-10-17";

describe("initialOdometerValue", () => {
  it("fill и сегодня — число трекера", () => {
    expect(initialOdometerValue(fresh(), "100", T, T)).toBe("120500");
    expect(initialOdometerValue(fresh(), "100", null, T)).toBe("120500");
  });
  it("событие не сегодня — запасное значение", () => {
    expect(initialOdometerValue(fresh(), "100", "2026-10-16", T)).toBe("100");
  });
  it("jump, skip и отсутствие — запасное значение", () => {
    expect(initialOdometerValue(fresh("jump"), "100", T, T)).toBe("100");
    expect(initialOdometerValue(fresh("skip"), "100", T, T)).toBe("100");
    expect(initialOdometerValue(null, "100", T, T)).toBe("100");
    expect(initialOdometerValue(undefined, "100", T, T)).toBe("100");
  });
});

describe("trackerNoteState", () => {
  it("нет prefill — none", () => {
    expect(trackerNoteState(null, "1", 1, T, T, NOW)).toEqual({ kind: "none" });
  });
  it("jump", () => {
    expect(trackerNoteState(fresh("jump"), "", 100000, T, T, NOW)).toEqual({ kind: "jump", km: 120500, diff: 20500 });
  });
  it("jump при событии не сегодня — none", () => {
    expect(trackerNoteState(fresh("jump"), "", 100000, "2026-10-16", T, NOW)).toEqual({ kind: "none" });
  });
  it("skip — none", () => {
    expect(trackerNoteState(fresh("skip"), "5", 1, T, T, NOW)).toEqual({ kind: "none" });
  });
  it("событие не сегодня — none", () => {
    expect(trackerNoteState(fresh(), "120500", 100000, "2026-10-16", T, NOW)).toEqual({ kind: "none" });
  });
  it("число совпало — fresh/stale", () => {
    expect(trackerNoteState(fresh(), "120500", 100000, T, T, NOW)).toEqual({ kind: "fresh", at: fresh().at });
    expect(trackerNoteState(stale(), "120500", 100000, T, T, NOW)).toEqual({ kind: "stale", at: stale().at });
  });
  it("правил и вернул исходное — снова fresh", () => {
    expect(trackerNoteState(fresh(), "120400", 100000, T, T, NOW).kind).toBe("edited");
    expect(trackerNoteState(fresh(), "120500", 100000, T, T, NOW).kind).toBe("fresh");
  });
  it("иное число — edited", () => {
    expect(trackerNoteState(fresh(), "", 100000, null, T, NOW)).toEqual({ kind: "edited", km: 120500 });
  });
});

describe("filledFlag", () => {
  it("только fill и совпавшее число", () => {
    expect(filledFlag(fresh(), "120500")).toBe(true);
    expect(filledFlag(fresh(), "120501")).toBe(false);
    expect(filledFlag(fresh("jump"), "120500")).toBe(false);
    expect(filledFlag(null, "1")).toBe(false);
  });

  it("кнопка не нажата — вручную, даже если число то же", () => {
    expect(filledFlag(fresh(), "120500", false)).toBe(false);
    expect(filledFlag(fresh(), "120500", true)).toBe(true);
  });
});
