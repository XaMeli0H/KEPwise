import { describe, expect, it } from "vitest";
import type { AssignmentSpan } from "@/lib/fleet/driver-at";
import { daySegments, driverTotals, filterDriverRows, vehicleDriverSplit, type DriverDayRow } from "./kepgeo-drivers";

// Сутки 05.10 по Берлину (UTC+2): 04.10 22:00Z … 05.10 22:00Z.
const FROM = "2026-10-04T22:00:00.000Z";
const TO = "2026-10-05T22:00:00.000Z";

const span = (employeeId: string, assignedAt: string, releasedAt: string | null, startKnown = true): AssignmentSpan => ({
  employeeId,
  assignedAt,
  releasedAt,
  startKnown,
});

describe("daySegments — отрезки суток по передачам", () => {
  it("KW BL 21: передача в 09:30 делит день на Grecu и Ciobotaru", () => {
    const spans = [
      span("grecu", "2026-09-14T06:00:00.000Z", "2026-10-05T07:30:00.000Z"),
      span("victorin", "2026-10-05T07:30:00.000Z", null),
    ];
    expect(daySegments(spans, FROM, TO, "victorin")).toEqual([
      { from: FROM, to: "2026-10-05T07:30:00.000Z", employeeId: "grecu" },
      { from: "2026-10-05T07:30:00.000Z", to: TO, employeeId: "victorin" },
    ]);
  });

  it("один водитель весь день — один отрезок на сутки", () => {
    const spans = [span("grecu", "2026-09-14T06:00:00.000Z", "2026-10-06T07:30:00.000Z")];
    expect(daySegments(spans, FROM, TO, "victorin")).toEqual([{ from: FROM, to: TO, employeeId: "grecu" }]);
  });

  it("журнала нет вовсе — сутки за нынешним водителем (общее правило)", () => {
    expect(daySegments([], FROM, TO, "victorin")).toEqual([{ from: FROM, to: TO, employeeId: "victorin" }]);
  });

  it("журнал есть, а на сутки никого — «не указан», а не нынешний", () => {
    const spans = [span("victorin", "2026-10-07T06:00:00.000Z", null)];
    expect(daySegments(spans, FROM, TO, "victorin")).toEqual([{ from: FROM, to: TO, employeeId: null }]);
  });

  it("машину вернули на базу днём — до возврата водитель, после «не указан»", () => {
    const spans = [span("grecu", "2026-09-14T06:00:00.000Z", "2026-10-05T14:00:00.000Z")];
    expect(daySegments(spans, FROM, TO, null)).toEqual([
      { from: FROM, to: "2026-10-05T14:00:00.000Z", employeeId: "grecu" },
      { from: "2026-10-05T14:00:00.000Z", to: TO, employeeId: null },
    ]);
  });

  it("закрепление «с начала времён» (чистка 150) начинается с суток, а не с даты строки", () => {
    const spans = [span("old", "2026-10-05T12:00:00.000Z", "2026-10-05T10:00:00.000Z", false), span("new", "2026-10-05T10:00:00.000Z", null)];
    expect(daySegments(spans, FROM, TO, null)).toEqual([
      { from: FROM, to: "2026-10-05T10:00:00.000Z", employeeId: "old" },
      { from: "2026-10-05T10:00:00.000Z", to: TO, employeeId: "new" },
    ]);
  });
});

const row = (p: Partial<DriverDayRow>): DriverDayRow => ({
  vehicleId: "veh_1",
  day: "2026-10-05",
  distanceKm: 0,
  liters: null,
  driverId: null,
  split: false,
  ...p,
});

describe("driverTotals — кто сколько проехал", () => {
  const rows = [
    row({ day: "2026-09-30", distanceKm: 220, liters: 33.7, driverId: "grecu" }),
    row({ day: "2026-10-05", distanceKm: 20, liters: 3, driverId: "grecu", split: true }),
    row({ day: "2026-10-05", distanceKm: 70, liters: 10.5, driverId: "victorin", split: true }),
    row({ vehicleId: "veh_2", day: "2026-10-05", distanceKm: 50, liters: null, driverId: null }),
  ];

  it("километры и литры у каждого свои, «не указан» последним", () => {
    const t = driverTotals(rows);
    expect(t.map((d) => [d.driverId, d.km])).toEqual([
      ["grecu", 240],
      ["victorin", 70],
      [null, 50],
    ]);
    expect(t[0].liters).toBeCloseTo(36.7);
    expect(t[2].liters).toBeNull();
  });

  it("день, поделённый передачей, считается одним днём, а не двумя", () => {
    const [grecu] = driverTotals(rows);
    expect(grecu.knownDays).toBe(2);
  });

  it("подытоги машины по водителям", () => {
    expect(vehicleDriverSplit(rows.filter((r) => r.vehicleId === "veh_1"))).toEqual([
      { driverId: "grecu", km: 240 },
      { driverId: "victorin", km: 70 },
    ]);
  });
});

describe("filterDriverRows — поиск оставляет дни водителя, а не машину целиком", () => {
  const rows = [
    row({ day: "2026-09-30", distanceKm: 220, driverId: "grecu" }),
    row({ day: "2026-10-05", distanceKm: 70, driverId: "victorin", split: true }),
  ];
  const plate = () => "KW-BL 21";
  const name = (id: string | null) => (id === "grecu" ? "Gheorghe Grecu" : "Victorin Ciobotaru");

  it("по фамилии — только его строки", () => {
    expect(filterDriverRows(rows, "grecu", plate, name).map((r) => r.driverId)).toEqual(["grecu"]);
  });
  it("по номеру — машина целиком", () => {
    expect(filterDriverRows(rows, "kwbl21", plate, name)).toHaveLength(2);
  });
});
