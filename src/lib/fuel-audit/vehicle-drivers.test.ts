import { describe, expect, it } from "vitest";
import { periodDrivers, type DriverAssignment } from "./vehicle-drivers";

const TZ = "Europe/Berlin";
const a = (o: Partial<DriverAssignment>): DriverAssignment => ({
  employee_id: "e1", vehicle_id: "v1", assigned_at: "2026-09-01T06:00:00Z", released_at: null, start_known: true, ...o,
});
const SEPT_2 = { from: "2026-09-16", to: "2026-09-30" };

describe("periodDrivers — водитель периода для подписи машины", () => {
  it("закреплённый большую часть дней, а не последний", () => {
    // Иван до 25.09 (10 дней периода), Пётр с 26.09 (5 дней).
    const r = periodDrivers(
      [a({ employee_id: "ivan", released_at: "2026-09-25T15:00:00Z" }), a({ employee_id: "petr", assigned_at: "2026-09-26T06:00:00Z" })],
      ["v1"], SEPT_2, TZ,
    );
    expect(r.get("v1")).toBe("ivan");
  });

  it("закрепление «с начала времён» (start_known = false) действует с первого дня", () => {
    const r = periodDrivers([a({ employee_id: "old", assigned_at: "2026-10-01T00:00:00Z", start_known: false })], ["v1"], SEPT_2, TZ);
    expect(r.get("v1")).toBe("old");
  });

  it("день — в поясе организации: снятие в 23:30 по Берлину ещё в этом дне", () => {
    // 30.09 21:30 UTC = 30.09 23:30 Berlin: на 30.09 машина ещё за ним.
    const r = periodDrivers([a({ employee_id: "late", released_at: "2026-09-30T21:30:00Z" })], ["v1"], { from: "2026-09-30", to: "2026-09-30" }, TZ);
    expect(r.get("v1")).toBe("late");
  });

  it("машина без закреплений в периоде — водителя нет", () => {
    const r = periodDrivers([a({ released_at: "2026-09-10T10:00:00Z" })], ["v1", "v2"], SEPT_2, TZ);
    expect(r.get("v1")).toBeNull();
    expect(r.get("v2")).toBeNull();
  });
});
