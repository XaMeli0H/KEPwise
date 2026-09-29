import { describe, expect, it } from "vitest";
import {
  currentFxDue,
  currentFxDueByVehicle,
  fxDaysLeft,
  fxPushKey,
  fxPushPlan,
  fxTone,
  monthEnd,
  parseFxDue,
} from "./extinguisher";

const r = (fx: boolean | undefined, due: string | null, vehicle_id = "v1") => ({
  vehicle_id,
  equipment: fx === undefined ? {} : { fire_extinguisher: fx },
  fire_extinguisher_due: due,
});

describe("monthEnd / parseFxDue", () => {
  it("last day of month, including February of a leap year", () => {
    expect(monthEnd(2026, 10)).toBe("2026-10-31");
    expect(monthEnd(2028, 2)).toBe("2028-02-29");
  });
  it("stores the end of the month and allows the past", () => {
    expect(parseFxDue("2026-10", "2026-09-29")).toEqual({ due: "2026-10-31" });
    expect(parseFxDue("2025-01", "2026-09-29")).toEqual({ due: "2025-01-31" });
    expect(parseFxDue("", "2026-09-29")).toEqual({ due: null });
  });
  it("refuses garbage and typos far in the future", () => {
    expect(parseFxDue("10/2026", "2026-09-29")).toEqual({ refusal: "errFxDueInvalid" });
    expect(parseFxDue("2026-13", "2026-09-29")).toEqual({ refusal: "errFxDueInvalid" });
    expect(parseFxDue("2029-09", "2026-09-29")).toEqual({ due: "2029-09-30" });
    expect(parseFxDue("2029-10", "2026-09-29")).toEqual({ refusal: "errFxDueTooFar" });
    expect(parseFxDue("2062-10", "2026-09-29")).toEqual({ refusal: "errFxDueTooFar" });
  });
});

describe("currentFxDue", () => {
  it("takes the newest round with a date", () => {
    expect(currentFxDue([r(true, "2027-03-31"), r(true, "2026-10-31")])).toBe("2027-03-31");
  });
  it("checked without a date = sticker unchanged, looks further back", () => {
    expect(currentFxDue([r(true, null), r(true, "2026-10-31")])).toBe("2026-10-31");
  });
  it("unchecked in the latest round = no extinguisher, reminders stop", () => {
    expect(currentFxDue([r(false, null), r(true, "2026-10-31")])).toBeNull();
    expect(currentFxDue([r(undefined, null), r(true, "2026-10-31")])).toBeNull();
  });
  it("no rounds — no date", () => {
    expect(currentFxDue([])).toBeNull();
  });
  it("groups by vehicle", () => {
    const m = currentFxDueByVehicle([r(true, "2027-01-31", "a"), r(false, null, "b"), r(true, "2026-01-31", "b")]);
    expect(m.get("a")).toBe("2027-01-31");
    expect(m.has("b")).toBe(false);
  });
});

describe("fxTone", () => {
  const due = "2026-10-31";
  it("yellow a month ahead, red a week ahead and after expiry", () => {
    expect(fxTone(due, "2026-09-30")).toBe("ok"); // 31 days
    expect(fxTone(due, "2026-10-01")).toBe("yellow"); // 30
    expect(fxTone(due, "2026-10-23")).toBe("yellow"); // 8
    expect(fxTone(due, "2026-10-24")).toBe("red"); // 7
    expect(fxTone(due, "2026-11-01")).toBe("red"); // expired
    expect(fxTone(null, "2026-11-01")).toBe("ok");
  });
  it("last day of the month still counts as valid", () => {
    expect(fxDaysLeft(due, "2026-10-31")).toBe(0);
    expect(fxDaysLeft(due, "2026-11-01")).toBe(-1);
  });
});

describe("fxPushPlan", () => {
  it("sends exactly at thresholds", () => {
    expect(fxPushPlan(30)).toEqual({ send: 30, skip: [] });
    expect(fxPushPlan(7)).toEqual({ send: 7, skip: [30] });
    expect(fxPushPlan(3)).toEqual({ send: 3, skip: [30, 7] });
    expect(fxPushPlan(1)).toEqual({ send: 1, skip: [30, 7, 3] });
  });
  it("catches up with only the tightest crossed threshold", () => {
    expect(fxPushPlan(5)).toEqual({ send: 7, skip: [30] });
    expect(fxPushPlan(0)).toEqual({ send: 1, skip: [30, 7, 3] });
    expect(fxPushPlan(31)).toEqual({ send: null, skip: [] });
  });
  it("one 'expired' push within a week after the month ends, then silence", () => {
    expect(fxPushPlan(-1).send).toBe("expired");
    expect(fxPushPlan(-7).send).toBe("expired");
    expect(fxPushPlan(-8)).toEqual({ send: null, skip: [30, 7, 3, 1, "expired"] });
  });
  it("new sticker = new key series", () => {
    expect(fxPushKey("v", "2026-10-31", 7)).not.toBe(fxPushKey("v", "2028-10-31", 7));
  });
});
