import { describe, expect, it } from "vitest";
import type { VehicleDriverPick } from "@/lib/fleet/driver-at";
import type { BoardEmployee } from "@/lib/tourenplanung/board";
import type { DriverDay } from "./expected-km";
import {
  attributeTourDays,
  flexDaysForVehicle,
  offRoadDays,
  tourDriverDays,
  vehicleOfDriver,
  type FlexDayInput,
} from "./plan-attribution";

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

describe("offRoadDays — машина в ремонте или выведена из работы", () => {
  const WEEK = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const dayOf = (iso: string) => iso.slice(0, 10);
  it("день начала и день конца ремонта — оба вне работы", () => {
    const events = [
      { createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" },
      { createdAt: "2026-10-07T15:00:00Z", previousStatus: "in_maintenance", newStatus: "active" },
    ];
    expect([...offRoadDays(events, WEEK, dayOf, "active")].sort()).toEqual(["2026-10-06", "2026-10-07"]);
  });
  it("выведена из работы без событий — вся неделя", () => {
    expect(offRoadDays([], WEEK, dayOf, "out_of_service").size).toBe(5);
  });
  it("резерв и база — в работе", () => {
    expect(offRoadDays([], WEEK, dayOf, "reserved").size).toBe(0);
    expect(offRoadDays([], WEEK, dayOf, "at_base").size).toBe(0);
  });
});

describe("flexDaysForVehicle — норма без тура", () => {
  const WEEK = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const courier = (over: Partial<BoardEmployee> = {}): BoardEmployee => ({
    id: "c1", full_name: "c1", is_driver: true, is_flex: false, employed_since: "2024-01-01",
    internship_started_on: null, employed_until: null, archived_at: null, ...over,
  });
  const known: VehicleDriverPick = { employeeId: "c1", startKnown: true, fromFallback: false, rank: Date.parse("2026-01-01T00:00:00.000Z") };
  const input = (over: Partial<FlexDayInput> = {}): FlexDayInput => ({
    norm: 200, workdays: WEEK, holidays: new Map(), tourDays: new Set(),
    picks: new Map<string, VehicleDriverPick | null>(WEEK.map((d) => [d, known])), isMainVehicle: () => true,
    employees: new Map([["c1", courier()]]), absences: [], marks: new Set(), offRoad: new Set(), tz: "Europe/Berlin",
    ...over,
  });
  const days = (rows: DriverDay[]) => rows.map((r) => r.day);
  const picksWith = (patch: Record<string, VehicleDriverPick | null>) =>
    new Map<string, VehicleDriverPick | null>([...WEEK.map((d): [string, VehicleDriverPick | null] => [d, known]), ...Object.entries(patch)]);

  it("рабочая неделя курьера — пять дней по норме, вне тура ноль", () => {
    expect(flexDaysForVehicle(input())).toEqual(WEEK.map((day) => ({ day, employeeId: "c1", tourKmNorm: 200, extraKm: 0, flex: true })));
  });
  it("норма не задана — ничего", () => {
    expect(flexDaysForVehicle(input({ norm: null }))).toEqual([]);
  });
  it("день с приписанным туром — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ tourDays: new Set(["2026-10-06"]) })))).toEqual(["2026-10-05", "2026-10-07", "2026-10-08", "2026-10-09"]);
  });
  it("праздник — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ holidays: new Map([["2026-10-07", "Feiertag"]]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-08", "2026-10-09"]);
  });
  it("нерабочий день локации (нет в workdays) — без нормы", () => {
    const picks = picksWith({ "2026-10-10": known });
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(WEEK);
  });
  it("отрезок «с начала времён» — без нормы", () => {
    const picks = picksWith({ "2026-10-05": { ...known, startKnown: false, rank: Number.NEGATIVE_INFINITY } });
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(WEEK.slice(1));
  });
  it("запасной ответ «нынешний водитель» — без нормы", () => {
    const picks = picksWith({ "2026-10-06": { ...known, startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY } });
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(["2026-10-05", "2026-10-07", "2026-10-08", "2026-10-09"]);
  });
  it("водителя на машине в день нет — без нормы", () => {
    const picks = picksWith({ "2026-10-07": null });
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-08", "2026-10-09"]);
  });
  it("в этот день его машина — другая: норма не этой машине", () => {
    expect(days(flexDaysForVehicle(input({ isMainVehicle: (day) => day !== "2026-10-08" })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-09"]);
  });
  it("не водитель — ничего", () => {
    expect(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ is_driver: false })]]) }))).toEqual([]);
  });
  it("уволен (employed_until 07.10) — только дни до и включая 07.10", () => {
    expect(days(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ employed_until: "2026-10-07" })]]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07"]);
  });
  it("принят с 07.10 — только дни с 07.10", () => {
    expect(days(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ employed_since: "2026-10-07" })]]) })))).toEqual(["2026-10-07", "2026-10-08", "2026-10-09"]);
  });
  it("отпуск — без нормы", () => {
    const absences = [{ employee_id: "c1", starts_on: "2026-10-06", ends_on: "2026-10-07", reason: "vacation" as const }];
    expect(days(flexDaysForVehicle(input({ absences })))).toEqual(["2026-10-05", "2026-10-08", "2026-10-09"]);
  });
  it("открытый больничный — без нормы со дня начала и дальше", () => {
    const absences = [{ employee_id: "c1", starts_on: "2026-10-08", ends_on: null, reason: "sick" as const }];
    expect(days(flexDaysForVehicle(input({ absences })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07"]);
  });
  it("отпуск другого человека не мешает", () => {
    const absences = [{ employee_id: "other", starts_on: "2026-10-06", ends_on: "2026-10-07", reason: "vacation" as const }];
    expect(flexDaysForVehicle(input({ absences }))).toHaveLength(5);
  });
  it("Frei и «в другом месте» в листе курьеров — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ marks: new Set(["c1|2026-10-05", "c1|2026-10-08"]) })))).toEqual(["2026-10-06", "2026-10-07", "2026-10-09"]);
  });
  it("машина в ремонте — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ offRoad: new Set(["2026-10-09"]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]);
  });
  it("человек не найден среди сотрудников компании — ничего", () => {
    expect(flexDaysForVehicle(input({ employees: new Map() }))).toEqual([]);
  });
  it("признак FLEX не участвует", () => {
    expect(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ is_flex: true })]]) }))).toHaveLength(5);
  });
});
