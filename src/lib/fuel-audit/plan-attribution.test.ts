import { describe, expect, it } from "vitest";
import type { VehicleDriverPick } from "@/lib/fleet/driver-at";
import { attributeTourDays, tourDriverDays, vehicleOfDriver } from "./plan-attribution";

describe("vehicleOfDriver — машина человека в день", () => {
  const pick = (employeeId: string, assignedAt: string | null): VehicleDriverPick =>
    assignedAt
      ? { employeeId, startKnown: true, fromFallback: false, rank: Date.parse(assignedAt) }
      : { employeeId, startKnown: false, fromFallback: false, rank: Number.NEGATIVE_INFINITY };

  it("назван у двух машин — машина с самым поздним началом закрепления", () => {
    const picks = new Map([["v1", pick("e1", "2026-09-01T06:00:00.000Z")], ["v2", pick("e1", "2026-09-10T06:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e1")).toBe("v2");
  });
  it("начало одинаковое — меньший id машины", () => {
    const picks = new Map([["v9", pick("e2", "2026-09-01T06:00:00.000Z")], ["v3", pick("e2", "2026-09-01T06:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e2")).toBe("v3");
  });
  it("известное начало важнее «с начала времён»", () => {
    const picks = new Map([["v1", pick("e3", null)], ["v2", pick("e3", "2026-01-01T00:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e3")).toBe("v2");
  });
  it("машина без водителя никому не отдаётся", () => {
    expect(vehicleOfDriver(new Map([["v1", null]])).size).toBe(0);
  });
});

describe("attributeTourDays — тур дня одной машине", () => {
  const of = (m: Record<string, string>) => (day: string, emp: string) => m[`${day}|${emp}`] ?? null;

  it("водитель дня на своей машине", () => {
    const out = attributeTourDays([{ day: "2026-10-05", tourId: "t1", employeeId: "s", stammId: "s" }], of({ "2026-10-05|s": "vS" }));
    expect([...out.entries()]).toEqual([["vS", [{ day: "2026-10-05", tourId: "t1", employeeId: "s" }]]]);
  });
  it("подменный без машины — машина штатного", () => {
    const out = attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: "s" }], of({ "2026-10-08|s": "vS" }));
    expect(out.get("vS")).toEqual([{ day: "2026-10-08", tourId: "t1", employeeId: "r" }]);
  });
  it("подменный со своей машиной — его машина, штатному ничего", () => {
    const out = attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: "s" }], of({ "2026-10-08|r": "vR", "2026-10-08|s": "vS" }));
    expect([...out.keys()]).toEqual(["vR"]);
  });
  it("тур никто не вёл — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: null, stammId: "s" }], of({ "2026-10-08|s": "vS" })).size).toBe(0);
  });
  it("штатный ушёл или переведён (stammId null), у водителя машины нет — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: null }], of({})).size).toBe(0);
  });
  it("вёл сам штатный, а машины у него в этот день нет — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "s", stammId: "s" }], of({})).size).toBe(0);
  });
  it("старый тур-день без поля stammId — только машина водителя", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r" }], of({})).size).toBe(0);
  });
  it("один тур-день — не больше одной машины", () => {
    const days = [
      { day: "2026-10-05", tourId: "t1", employeeId: "s", stammId: "s" },
      { day: "2026-10-05", tourId: "t2", employeeId: "r", stammId: "s" },
      { day: "2026-10-06", tourId: "t1", employeeId: "r", stammId: "s" },
    ];
    const out = attributeTourDays(days, of({ "2026-10-05|s": "vS", "2026-10-05|r": "vR", "2026-10-06|s": "vS", "2026-10-06|r": "vR" }));
    const all = [...out.values()].flat().map((r) => `${r.day}|${r.tourId}`);
    expect(all.sort()).toEqual(["2026-10-05|t1", "2026-10-05|t2", "2026-10-06|t1"]);
  });
});

describe("tourDriverDays — приписанные тур-дни в дни плана", () => {
  const rows = [
    { day: "2026-09-21", tourId: "t1", employeeId: "e1" },
    { day: "2026-09-21", tourId: "t2", employeeId: "e1" },
  ];
  const norms = new Map<string, number | null>([["t1", 120], ["t2", 40]]);
  const extra = new Map<string, number | null>([["e1", 15], ["e2", null]]);

  it("два тура одного дня — две строки, сложит их expectedKm", () => {
    expect(tourDriverDays(rows, norms, extra)).toEqual([
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 120, extraKm: 15 },
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 40, extraKm: 15 },
    ]);
  });
  it("нормы у тура нет — null, а не выдуманное число", () => {
    expect(tourDriverDays(rows, new Map(), extra).map((d) => d.tourKmNorm)).toEqual([null, null]);
  });
  it("километры вне тура не заполнены — null", () => {
    expect(tourDriverDays([{ day: "2026-09-22", tourId: "t1", employeeId: "e2" }], norms, extra)).toEqual([
      { day: "2026-09-22", employeeId: "e2", tourKmNorm: 120, extraKm: null },
    ]);
  });
});
