import { describe, expect, it } from "vitest";
import type { AssignmentSpan, VehicleDriverPick } from "@/lib/fleet/driver-at";
import type { StatusEvent } from "@/lib/fleet/status-at";
import type { BoardEmployee } from "@/lib/tourenplanung/board";
import type { DriverDay } from "./expected-km";
import { expectedKm } from "./expected-km";
import { addDays } from "./period";
import {
  attributeTourDays,
  buildDriverDays,
  buildPlanDays,
  courierDashDays,
  flexDaysForVehicle,
  flexNormMap,
  offRoadDays,
  tourDriverDays,
  vehicleOfDriver,
  type BuildDriverDaysInput,
  type FlexDayInput,
} from "./plan-attribution";

describe("vehicleOfDriver — машина человека в день", () => {
  const pick = (employeeId: string, assignedAt: string | null): VehicleDriverPick =>
    assignedAt
      ? { employeeId, startKnown: true, fromFallback: false, rank: Date.parse(assignedAt), assignedAt }
      : { employeeId, startKnown: false, fromFallback: false, rank: Number.NEGATIVE_INFINITY, assignedAt: "2026-09-16T10:00:00.000Z" };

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
  const known: VehicleDriverPick = { employeeId: "c1", startKnown: true, fromFallback: false, rank: Date.parse("2026-01-01T00:00:00.000Z"), assignedAt: "2026-01-01T00:00:00.000Z" };
  const input = (over: Partial<FlexDayInput> = {}): FlexDayInput => ({
    norm: 200, workdays: WEEK, holidays: new Map(), tourDays: new Set(),
    picks: new Map<string, VehicleDriverPick | null>(WEEK.map((d) => [d, known])), isMainVehicle: () => true,
    employees: new Map([["c1", courier()]]), absences: [], marks: new Set(), displaced: new Set(), offRoad: new Set(), tz: "Europe/Berlin",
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
  it("дни «—» (courierDashDays) — те же дни, что дни по норме, но без нормы", () => {
    const week = input({ tourDays: new Set(["2026-10-06"]), marks: new Set(["c1|2026-10-08"]) });
    expect(courierDashDays(week)).toEqual(days(flexDaysForVehicle(week)));
    // Без нормы дни те же: норма на выбор дней не влияет.
    expect(courierDashDays(input({ norm: null, tourDays: new Set(["2026-10-06"]), marks: new Set(["c1|2026-10-08"]) }))).toEqual(["2026-10-05", "2026-10-07", "2026-10-09"]);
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
  it("отрезок «начало не записано», записанный 06.10, — без нормы 05.10 и 06.10, с 07.10 норма", () => {
    const unknown: VehicleDriverPick = { ...known, startKnown: false, rank: Number.NEGATIVE_INFINITY, assignedAt: "2026-10-06T08:00:00.000Z" };
    const picks = new Map<string, VehicleDriverPick | null>(WEEK.map((d) => [d, unknown]));
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(WEEK.slice(2));
  });
  it("штатный, чей тур в этот день вёл другой, — без нормы (F1)", () => {
    expect(days(flexDaysForVehicle(input({ displaced: new Set(["c1|2026-10-07", "other|2026-10-08"]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-08", "2026-10-09"]);
  });
  it("запасной ответ «нынешний водитель» — без нормы", () => {
    const picks = picksWith({ "2026-10-06": { ...known, startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY, assignedAt: null } });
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

describe("buildDriverDays — неделя с подменой и курьером без тура", () => {
  const DAYS = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const dayBounds = new Map(DAYS.map((d) => [d, { from: `${d}T00:00:00.000Z`, to: `${addDays(d, 1)}T00:00:00.000Z` }]));
  const span = (employeeId: string, assignedAt = "2026-01-01T00:00:00.000Z", releasedAt: string | null = null): AssignmentSpan =>
    ({ employeeId, assignedAt, releasedAt, startKnown: true });
  const person = (id: string) => ({ id, full_name: id, is_driver: true, is_flex: false, employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null });
  const base = (over: Partial<BuildDriverDaysInput> = {}): BuildDriverDaysInput => ({
    vehicles: [
      { id: "vS", organizationId: "L1", status: "active", assignedEmployeeId: "s" },
      { id: "vF", organizationId: "L1", status: "active", assignedEmployeeId: "c" },
      { id: "vX", organizationId: "L1", status: "active", assignedEmployeeId: null },
    ],
    spans: { vS: [span("s")], vF: [span("c")] },
    dayBounds,
    plan: {
      // Штатный s ведёт t1 пн–ср, чт–пт в отпуске — тур ведёт r, у которого машины нет.
      days: DAYS.map((day) => ({ day, tourId: "t1", employeeId: day < "2026-10-08" ? "s" : "r", stammId: "s" })),
      employees: [person("s"), person("r"), person("c")],
      absences: [
        { employee_id: "s", starts_on: "2026-10-08", ends_on: "2026-10-09", reason: "vacation" },
        { employee_id: "c", starts_on: "2026-10-09", ends_on: "2026-10-09", reason: "sick" },
      ],
      marks: [],
    },
    tourNorms: new Map([["t1", 150], ["t2", 150]]),
    extraKm: new Map<string, number | null>([["s", 10], ["r", 20], ["c", null], ["old", 10]]),
    statusEvents: {},
    flexNorms: new Map([["L1", 200]]),
    workdaysOf: () => DAYS,
    holidaysOf: () => new Map(),
    tz: "Europe/Berlin",
    ...over,
  });

  it("машина штатного получает все пять дней тура: три его и два подменного", () => {
    const out = buildDriverDays(base());
    expect(out.vS).toEqual([
      ...DAYS.slice(0, 3).map((day) => ({ day, employeeId: "s", tourKmNorm: 150, extraKm: 10 })),
      ...DAYS.slice(3).map((day) => ({ day, employeeId: "r", tourKmNorm: 150, extraKm: 20 })),
    ]);
    // 3 × 160 + 2 × 170. По прежнему правилу было бы 3 × 160: дни подменного терялись.
    expect(expectedKm(out.vS)?.km).toBe(820);
    expect(expectedKm(out.vS)?.byDriver.map((b) => [b.employeeId, b.days])).toEqual([["s", 3], ["r", 2]]);
  });

  it("машина курьера без тура — норма в рабочие дни, кроме больничного", () => {
    const out = buildDriverDays(base());
    expect(out.vF).toEqual(DAYS.slice(0, 4).map((day) => ({ day, employeeId: "c", tourKmNorm: 200, extraKm: 0, flex: true })));
    expect(expectedKm(out.vF)).toMatchObject({ km: 800, flexDays: 4, flexNorm: 200 });
    expect(out.vX).toEqual([]);
  });

  it("один тур-день — одной машине во всём парке", () => {
    const out = buildDriverDays(base());
    const tourRows = Object.values(out).flat().filter((d) => !d.flex);
    expect(tourRows).toHaveLength(DAYS.length);
  });

  it("машина в ремонте со вторника — норма только в понедельник", () => {
    const statusEvents = { vF: [{ createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] };
    expect(buildDriverDays(base({ statusEvents })).vF.map((d) => d.day)).toEqual(["2026-10-05"]);
  });

  it("норма локации не задана — у курьера плана нет, как раньше", () => {
    expect(buildDriverDays(base({ flexNorms: new Map() })).vF).toEqual([]);
  });

  it("норма не задана — дни «—» курьера отдельным списком, кроме больничного; у машины без курьера пусто", () => {
    const out = buildPlanDays(base({ flexNorms: new Map() }));
    expect(out.dashDays.vF).toEqual(DAYS.slice(0, 4));
    expect(out.driverDays.vF).toEqual([]);
    expect(out.dashDays.vX).toEqual([]);
    // Машина штатного: тур во все дни — дней «—» нет.
    expect(out.dashDays.vS).toEqual([]);
  });

  it("норма не задана, машина в ремонте со вторника — день «—» только понедельник", () => {
    const statusEvents = { vF: [{ createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] };
    expect(buildPlanDays(base({ flexNorms: new Map(), statusEvents })).dashDays.vF).toEqual(["2026-10-05"]);
  });

  it("отпуск и больничный водителя машины без плана на ней — отдельным списком (№649)", () => {
    const out = buildPlanDays(base());
    // Курьер c на больничном в пятницу: на vF никого — день как выходной.
    expect(out.absentDays.vF).toEqual(["2026-10-09"]);
    // Штатный s в отпуске чт–пт, но его тур на его машине вёл r — дни в плане, не «отсутствие».
    expect(out.absentDays.vS).toEqual([]);
    expect(out.absentDays.vX).toEqual([]);
    // Водитель известен только как «нынешний» (журнала нет) — отпуск не прячет дыру в плане.
    expect(buildPlanDays(base({ spans: { vS: [span("s")] } })).absentDays.vF).toEqual([]);
    // Машина в ремонте в этот день — это ремонт, не отсутствие.
    const statusEvents = { vF: [{ createdAt: "2026-10-08T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] };
    expect(buildPlanDays(base({ statusEvents })).absentDays.vF).toEqual([]);
  });

  it("норма задана — дни «—» уже в плане по норме, отдельный список пуст (нет двойного учёта)", () => {
    const out = buildPlanDays(base());
    expect(out.dashDays.vF).toEqual([]);
    expect(out.driverDays.vF.map((d) => d.day)).toEqual(DAYS.slice(0, 4));
    expect(buildDriverDays(base())).toEqual(out.driverDays);
  });

  it("передача машины посреди дня: прежний водитель в этот день без машины", () => {
    // old на vH до 07.10 10:00 UTC, дальше new. old ведёт свой тур t2 06.10 и 07.10.
    const out = buildDriverDays(base({
      vehicles: [{ id: "vH", organizationId: "L1", status: "active", assignedEmployeeId: "new" }],
      spans: { vH: [span("old", "2026-01-01T00:00:00.000Z", "2026-10-07T10:00:00.000Z"), span("new", "2026-10-07T10:00:00.000Z")] },
      plan: {
        days: [
          { day: "2026-10-06", tourId: "t2", employeeId: "old", stammId: "old" },
          { day: "2026-10-07", tourId: "t2", employeeId: "old", stammId: "old" },
        ],
        employees: [person("old"), person("new")],
        absences: [],
        marks: [],
      },
      flexNorms: new Map(),
    }));
    expect(out.vH).toEqual([{ day: "2026-10-06", employeeId: "old", tourKmNorm: 150, extraKm: 10 }]);
  });

  it("инвариант: день машины — либо тур(ы), либо одна строка нормы, не оба", () => {
    // s ведёт тур в понедельник и вторник; в остальные дни норма курьера s без тура.
    const out = buildDriverDays(base({
      plan: { days: DAYS.slice(0, 2).map((day) => ({ day, tourId: "t1", employeeId: "s", stammId: "s" })), employees: [person("s"), person("c")], absences: [], marks: [] },
    }));
    for (const rows of Object.values(out)) {
      const byDay = new Map<string, DriverDay[]>();
      for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
      for (const dayRows of byDay.values()) {
        const flexRows = dayRows.filter((r) => r.flex);
        expect(flexRows.length === 0 || (flexRows.length === 1 && dayRows.length === 1)).toBe(true);
      }
    }
    expect(out.vS.map((r) => [r.day, !!r.flex])).toEqual(DAYS.map((d, i) => [d, i >= 2]));
  });

  it("инвариант: строка нормы — flex, норма локации, вне тура 0, чужой null не подмешан", () => {
    const rows = buildDriverDays(base()).vF;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r).toEqual({ day: r.day, employeeId: "c", tourKmNorm: 200, extraKm: 0, flex: true });
  });

  it("инвариант: локация без нормы (null) — строк нормы нет, результат как без норм вовсе", () => {
    const withNull = buildDriverDays(base({ flexNorms: new Map([["L1", null]]) }));
    expect(Object.values(withNull).flat().some((r) => r.flex)).toBe(false);
    expect(withNull).toEqual(buildDriverDays(base({ flexNorms: new Map() })));
    expect(withNull.vS).toEqual(buildDriverDays(base()).vS);
  });

  it("норма берётся по локации машины: у другой локации нормы нет", () => {
    const out = buildDriverDays(base({
      vehicles: [
        { id: "vF", organizationId: "L1", status: "active", assignedEmployeeId: "c" },
        { id: "vG", organizationId: "L2", status: "active", assignedEmployeeId: "c2" },
      ],
      spans: { vF: [span("c")], vG: [span("c2")] },
      plan: { days: [], employees: [person("c"), person("c2")], absences: [], marks: [] },
      flexNorms: new Map([["L1", 200]]),
    }));
    expect(out.vF).toHaveLength(5);
    expect(out.vG).toEqual([]);
  });

  it("паритет: без подмен и норм — то же, что прежний driverDaysForVehicle", () => {
    const vehicles = [
      { id: "v1", organizationId: "L1", status: "active", assignedEmployeeId: "e1" },
      { id: "v2", organizationId: "L1", status: "active", assignedEmployeeId: "e2" },
      { id: "v3", organizationId: "L1", status: "active", assignedEmployeeId: null },
    ];
    const planDaysList = [
      { day: "2026-10-05", tourId: "t1", employeeId: "e1", stammId: "e1" },
      { day: "2026-10-06", tourId: "t1", employeeId: "e1", stammId: "e1" },
      { day: "2026-10-06", tourId: "t2", employeeId: "e2", stammId: "e2" },
      { day: "2026-10-07", tourId: "t2", employeeId: null, stammId: "e2" },
      { day: "2026-10-08", tourId: "t2", employeeId: "e2", stammId: "e2" },
    ];
    const spans = { v1: [span("e1")], v2: [span("e2")] };
    const tourNorms = new Map<string, number | null>([["t1", 120], ["t2", null]]);
    const extraKm = new Map<string, number | null>([["e1", 15], ["e2", 0]]);
    const out = buildDriverDays(base({
      vehicles, spans, tourNorms, extraKm, flexNorms: new Map(),
      plan: { days: planDaysList, employees: [person("e1"), person("e2")], absences: [], marks: [] },
    }));
    expect(out.v1).toEqual([
      { day: "2026-10-05", employeeId: "e1", tourKmNorm: 120, extraKm: 15 },
      { day: "2026-10-06", employeeId: "e1", tourKmNorm: 120, extraKm: 15 },
    ]);
    // Строки выше — ответ прежнего driverDaysForVehicle на эту фикстуру. День без водителя тура (10-07) в плане не значится; у t2 нормы нет — null, километры вне тура — 0.
    expect(out.v2).toEqual([
      { day: "2026-10-06", employeeId: "e2", tourKmNorm: null, extraKm: 0 },
      { day: "2026-10-08", employeeId: "e2", tourKmNorm: null, extraKm: 0 },
    ]);
    expect(out.v3).toEqual([]);
  });

  it("детерминизм: порядок массивов и вставок в карты не меняет результат", () => {
    const b = base({
      plan: {
        days: [
          ...DAYS.map((day) => ({ day, tourId: "t1", employeeId: day < "2026-10-08" ? "s" : "r", stammId: "s" })),
          { day: "2026-10-05", tourId: "t2", employeeId: "s", stammId: "s" },
        ],
        employees: [person("s"), person("r"), person("c")],
        absences: base().plan.absences,
        marks: [],
      },
    });
    const reversed: BuildDriverDaysInput = {
      ...b,
      vehicles: [...b.vehicles].reverse(),
      spans: Object.fromEntries(Object.entries(b.spans).reverse()),
      dayBounds: new Map([...b.dayBounds].reverse()),
      plan: { ...b.plan, days: [...b.plan.days].reverse(), employees: [...b.plan.employees].reverse(), absences: [...b.plan.absences].reverse() },
      tourNorms: new Map([...b.tourNorms].reverse()),
      extraKm: new Map([...b.extraKm].reverse()),
      workdaysOf: () => [...DAYS].reverse(),
    };
    const a = buildDriverDays(b);
    const z = buildDriverDays(reversed);
    for (const v of b.vehicles) expect(z[v.id]).toEqual(a[v.id]);
    expect(a.vS.filter((r) => r.day === "2026-10-05")).toHaveLength(2);
  });
});

describe("buildDriverDays — F3, F6, F1, F2 (финальная волна)", () => {
  // Пн 05.10 – вт 03.11 без воскресений: 26 дней; берём первые 22.
  const DAYS22: string[] = [];
  for (let d = "2026-10-05"; DAYS22.length < 22; d = addDays(d, 1)) if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 0) DAYS22.push(d);
  const bounds = (days: readonly string[]) => new Map(days.map((d) => [d, { from: `${d}T00:00:00.000Z`, to: `${addDays(d, 1)}T00:00:00.000Z` }]));
  const person = (id: string) => ({ id, full_name: id, is_driver: true, is_flex: false, employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null });
  const span = (employeeId: string, assignedAt = "2026-01-01T00:00:00.000Z", releasedAt: string | null = null, startKnown = true): AssignmentSpan =>
    ({ employeeId, assignedAt, releasedAt, startKnown });
  const input = (days: readonly string[], over: Partial<BuildDriverDaysInput>): BuildDriverDaysInput => ({
    vehicles: [], spans: {}, dayBounds: bounds(days),
    plan: { days: [], employees: [], absences: [], marks: [] },
    tourNorms: new Map([["t1", 150], ["t2", 150]]), extraKm: new Map(), statusEvents: {},
    flexNorms: new Map([["L1", 200]]), workdaysOf: () => days, holidaysOf: () => new Map(), tz: "Europe/Berlin",
    ...over,
  });
  const v = (id: string, assignedEmployeeId: string | null = null) => ({ id, organizationId: "L1", status: "active", assignedEmployeeId });

  it("F3 (с 06.12): и без нормы история статусов читается — ремонт снимает день «—»", () => {
    let reads = 0;
    const statusEvents = new Proxy({} as Record<string, readonly StatusEvent[]>, {
      get(_t, key) {
        reads += 1;
        return typeof key === "string" ? [{ createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] : undefined;
      },
    });
    const days = DAYS22.slice(0, 5);
    const base = input(days, {
      vehicles: [v("vF", "c"), v("vS", "s")], spans: { vF: [span("c")], vS: [span("s")] },
      plan: { days: days.map((day) => ({ day, tourId: "t1", employeeId: "s", stammId: "s" })), employees: [person("c"), person("s")], absences: [], marks: [] },
      statusEvents,
    });
    // Без нормы ремонт со вторника оставляет день «—» только в понедельник (№462).
    expect(buildPlanDays({ ...base, flexNorms: new Map() }).dashDays.vF).toEqual([days[0]]);
    expect(buildPlanDays({ ...base, flexNorms: new Map([["L1", null]]) }).dashDays.vF).toEqual([days[0]]);
    expect(reads).toBeGreaterThan(0);
    // С нормой — ремонт со вторника снимает норму.
    expect(buildDriverDays(base).vF.map((r) => r.day)).toEqual([days[0]]);
    expect(reads).toBeGreaterThan(0);
  });

  it("F6: курьер по журналу на двух машинах — 7 дней норма A, 15 дней B, никогда обе в один день", () => {
    // A закреплена «с января» и не отпущена; на B его закрепили утром восьмого дня —
    // отрезки журнала перекрываются, как в прогоне ревьюера.
    const out = buildDriverDays(input(DAYS22, {
      vehicles: [v("vA", "c"), v("vB", "c")],
      spans: { vA: [span("c")], vB: [span("c", `${DAYS22[7]}T06:00:00.000Z`)] },
      plan: { days: [], employees: [person("c")], absences: [], marks: [] },
    }));
    expect(out.vA.map((r) => r.day)).toEqual(DAYS22.slice(0, 7));
    expect(out.vB.map((r) => r.day)).toEqual(DAYS22.slice(7));
    const daysA = new Set(out.vA.map((r) => r.day));
    expect(out.vB.some((r) => daysA.has(r.day))).toBe(false);
    expect(out.vA.length + out.vB.length).toBe(22);
    expect(expectedKm(out.vA)?.km).toBe(7 * 200);
    expect(expectedKm(out.vB)?.km).toBe(15 * 200);
  });

  describe("F1: штатного подменили, а он был на работе", () => {
    const days = DAYS22.slice(0, 5); // пн–пт
    const WED = days[2];
    // s — штатный t1, r — подменный со своей машиной (ведёт t2 в остальные дни), c — курьер без тура.
    const scenario = (absences: BuildDriverDaysInput["plan"]["absences"] = []) => input(days, {
      vehicles: [v("vS", "s"), v("vR", "r"), v("vF", "c")],
      spans: { vS: [span("s")], vR: [span("r")], vF: [span("c")] },
      plan: {
        days: [
          ...days.map((day) => ({ day, tourId: "t1", employeeId: day === WED ? "r" : "s", stammId: "s" })),
          ...days.filter((d) => d !== WED).map((day) => ({ day, tourId: "t2", employeeId: "r", stammId: "r" })),
        ],
        employees: [person("s"), person("r"), person("c")],
        absences,
        marks: [],
      },
      extraKm: new Map([["s", 0], ["r", 0]]),
    });

    it("штатный на месте, тур вёл подменный на своей машине — у машины штатного ни тура, ни нормы", () => {
      const out = buildDriverDays(scenario());
      expect(out.vR.filter((r) => r.day === WED)).toEqual([{ day: WED, employeeId: "r", tourKmNorm: 150, extraKm: 0 }]);
      expect(out.vS.filter((r) => r.day === WED)).toEqual([]);
      // Остальные дни машины штатного — его тур, без нормы.
      expect(out.vS.map((r) => [r.day, !!r.flex])).toEqual(days.filter((d) => d !== WED).map((d) => [d, false]));
      expect(expectedKm(out.vS)?.km).toBe(4 * 150);
    });

    it("штатный в отпуске — как раньше: нормы нет, тур у машины подменного", () => {
      const out = buildDriverDays(scenario([{ employee_id: "s", starts_on: WED, ends_on: WED, reason: "vacation" }]));
      expect(out.vS.filter((r) => r.day === WED)).toEqual([]);
      expect(out.vR.filter((r) => r.day === WED).map((r) => r.employeeId)).toEqual(["r"]);
    });

    it("курьер, который ничей не штатный, — норма каждый день, как раньше", () => {
      const out = buildDriverDays(scenario());
      expect(out.vF).toEqual(days.map((day) => ({ day, employeeId: "c", tourKmNorm: 200, extraKm: 0, flex: true })));
    });

    it("штатного подменили, а сам он вёл другой тур — день тура, не нормы", () => {
      const s = scenario();
      const out = buildDriverDays({ ...s, plan: { ...s.plan, days: [...s.plan.days, { day: WED, tourId: "t3", employeeId: "s", stammId: "x" }] } });
      expect(out.vS.filter((r) => r.day === WED)).toEqual([{ day: WED, employeeId: "s", tourKmNorm: null, extraKm: 0 }]);
    });
  });

  describe("F2: строка журнала «начало не записано» (чистка 150)", () => {
    // 15.09 – 19.09 2026 — вт–сб; чистка записала строку 16.09 в 10:00 UTC (12:00 по Берлину).
    const SEP = ["2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"];
    const at = (spans: AssignmentSpan[], assignedEmployeeId: string | null = "c") => buildDriverDays(input(SEP, {
      vehicles: [v("vF", assignedEmployeeId)], spans: { vF: spans },
      plan: { days: [], employees: [person("c")], absences: [], marks: [] },
    })).vF.map((r) => r.day);

    it("записана 16.09 — нормы нет 16.09 и раньше, есть с 17.09", () => {
      expect(at([span("c", "2026-09-16T10:00:00.000Z", null, false)])).toEqual(["2026-09-17", "2026-09-18", "2026-09-19"]);
    });
    it("записана поздно вечером 16.09 по Берлину (22:30 UTC = 00:30 17.09) — норма с 18.09", () => {
      expect(at([span("c", "2026-09-16T22:30:00.000Z", null, false)])).toEqual(["2026-09-18", "2026-09-19"]);
    });
    it("журнала нет вовсе, есть только «нынешний водитель» — нормы нет", () => {
      expect(at([])).toEqual([]);
    });
    it("строка «начало не записано» закрыта 18.09 — норма только 17.09 и 18.09", () => {
      expect(at([span("c", "2026-09-16T10:00:00.000Z", "2026-09-18T12:00:00.000Z", false)])).toEqual(["2026-09-17", "2026-09-18"]);
    });
  });
});

describe("flexNormMap — нормы локаций из tour_settings", () => {
  it("числа и пустые значения по локациям; строка из базы — число", () => {
    const m = flexNormMap({ data: [{ organization_id: "L1", flex_km_norm: 200 }, { organization_id: "L2", flex_km_norm: null }, { organization_id: "L3", flex_km_norm: "180" }], error: null });
    expect([...(m ?? new Map()).entries()]).toEqual([["L1", 200], ["L2", null], ["L3", 180]]);
  });
  it("таблицы ещё нет (код раньше миграции 286, PGRST205) — нормы нет, остальное считается", () => {
    const m = flexNormMap({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.tour_settings' in the schema cache" } });
    expect(m).not.toBeNull();
    expect(m?.size).toBe(0);
  });
  it("любой другой сбой чтения — null: правило K в этот прогон молчит", () => {
    expect(flexNormMap({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })).toBeNull();
    expect(flexNormMap({ data: null, error: { message: "fetch failed" } })).toBeNull();
    expect(flexNormMap({ data: null, error: null })).toBeNull();
  });
});
