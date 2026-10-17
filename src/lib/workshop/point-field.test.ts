import { describe, expect, it } from "vitest";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { dueFor } from "@/lib/workshop/service-plan";
import { effectiveCurrent, pointSave, showTrackerButton } from "./point-field";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

const fill: OdometerPrefill = { km: 50_300, at: "2026-10-18T08:00:00.000Z", token: "tok", decision: "fill" };
const jump: OdometerPrefill = { ...fill, km: 90_000, decision: "jump" };

describe("поле «сделано на км»", () => {
  it("кнопка: только при decision fill и если число не совпадает с сохранённым", () => {
    expect(showTrackerButton(fill, "")).toBe(true);
    expect(showTrackerButton(fill, "40000")).toBe(true);
    expect(showTrackerButton(fill, "50300")).toBe(false);
    expect(showTrackerButton(jump, "")).toBe(false);
    expect(showTrackerButton(undefined, "")).toBe(false);
  });

  it("нажатие кнопки → сохранение с токеном и filled", () => {
    expect(pointSave("50300", null, fill, true)).toEqual({ odometer: 50300, trackerToken: "tok", trackerFilled: true });
  });

  it("число поправили после кнопки — filled false", () => {
    expect(pointSave("50200", null, fill, true)?.trackerFilled).toBe(false);
  });

  it("пустое поле очищает точку и остаётся пустым (null, без filled)", () => {
    expect(pointSave("", 40000, fill, false)).toEqual({ odometer: null, trackerToken: "tok", trackerFilled: false });
  });

  it("нетронутая строка не сохраняется", () => {
    expect(pointSave("", null, fill, false)).toBeNull();
    expect(pointSave("40000", 40000, fill, false)).toBeNull();
  });

  it("точка по трекеру не попадает в «ahead»", () => {
    const item = { interval_km: 30000, interval_months: null } as unknown as ServicePlanItem;
    const point = { last_done_odometer: 50_300, skipped_at: null, last_done_on: null } as unknown as VehicleServicePoint;
    expect(dueFor(item, point, 50_000, "2026-10-18").state).toBe("ahead");
    expect(dueFor(item, point, effectiveCurrent(50_000, fill), "2026-10-18").state).not.toBe("ahead");
    expect(effectiveCurrent(50_000, jump)).toBe(50_000);
  });
});
