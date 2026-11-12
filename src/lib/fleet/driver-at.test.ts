import { describe, expect, it } from "vitest";
import { driverOfVehicleOnDay, pickVehicleDriverOnDay, type AssignmentSpan } from "./driver-at";

// Сутки 10.09 по Берлину: с 09.09 22:00 UTC до 10.09 22:00 UTC.
const from = "2026-09-09T22:00:00.000Z";
const to = "2026-09-10T22:00:00.000Z";

function span(p: Partial<AssignmentSpan> = {}): AssignmentSpan {
  return {
    employeeId: "e1",
    assignedAt: "2026-01-01T00:00:00.000Z",
    releasedAt: null,
    startKnown: true,
    ...p,
  };
}

describe("driverOfVehicleOnDay — кто отвечал за машину в этот день", () => {
  it("без журнала отвечает текущим водителем: парк бывает старше журнала", () => {
    expect(driverOfVehicleOnDay([], from, to, "current")).toBe("current");
  });

  it("журнал есть, но на эти сутки никого — молчит, а не подставляет нынешнего", () => {
    const closed = span({ releasedAt: "2026-09-01T00:00:00.000Z" });
    expect(driverOfVehicleOnDay([closed], from, to, "current")).toBeNull();
  });

  it("берёт того, кто ездил ТОГДА, а не того, кто ездит сейчас", () => {
    const spans = [
      span({ employeeId: "old", releasedAt: "2026-09-10T09:00:00.000Z" }),
      span({ employeeId: "new", assignedAt: "2026-09-10T09:00:00.000Z" }),
    ];
    // Смена в середине дня: отрезок, начавшийся позже, и выигрывает.
    expect(driverOfVehicleOnDay(spans, from, to, null)).toBe("new");
    // Те же данные сутками раньше называют прежнего водителя.
    expect(driverOfVehicleOnDay(spans, "2026-09-08T22:00:00.000Z", "2026-09-09T22:00:00.000Z", null)).toBe("old");
  });

  it("известное закрепление важнее закрепления «с начала времён»", () => {
    const spans = [
      span({ employeeId: "unknown", startKnown: false, assignedAt: "2026-09-10T12:00:00.000Z" }),
      span({ employeeId: "known", assignedAt: "2026-03-01T00:00:00.000Z" }),
    ];
    expect(driverOfVehicleOnDay(spans, from, to, null)).toBe("known");
  });

  it("на равных отрезках отвечает одинаково при каждом прогоне", () => {
    const spans = [span({ employeeId: "b" }), span({ employeeId: "a" })];
    expect(driverOfVehicleOnDay(spans, from, to, null)).toBe("a");
    expect(driverOfVehicleOnDay([...spans].reverse(), from, to, null)).toBe("a");
  });

  it("отрезок, начавшийся после конца суток, в счёт не идёт", () => {
    const later = span({ employeeId: "later", assignedAt: "2026-09-11T00:00:00.000Z" });
    expect(driverOfVehicleOnDay([later], from, to, null)).toBeNull();
  });
});

describe("pickVehicleDriverOnDay — тот же водитель и откуда он взялся", () => {
  it("журнала нет — запасной ответ помечен", () => {
    expect(pickVehicleDriverOnDay([], from, to, "current")).toEqual({
      employeeId: "current", startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY, assignedAt: null,
    });
    expect(pickVehicleDriverOnDay([], from, to, null)).toBeNull();
  });

  it("отрезок с известным началом несёт момент начала", () => {
    const s = span({ employeeId: "e7", assignedAt: "2026-09-01T06:00:00.000Z" });
    expect(pickVehicleDriverOnDay([s], from, to, null)).toEqual({
      employeeId: "e7", startKnown: true, fromFallback: false, rank: Date.parse("2026-09-01T06:00:00.000Z"),
      assignedAt: "2026-09-01T06:00:00.000Z",
    });
  });

  it("отрезок «с начала времён» — без начала и не запасной", () => {
    expect(pickVehicleDriverOnDay([span({ employeeId: "old", startKnown: false })], from, to, "current")).toEqual({
      employeeId: "old", startKnown: false, fromFallback: false, rank: Number.NEGATIVE_INFINITY,
      // Момент записи строки — по нему норма курьера считает «с этого дня известно» (F2).
      assignedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("ответ совпадает с driverOfVehicleOnDay на любых отрезках", () => {
    const cases: AssignmentSpan[][] = [
      [],
      [span({ releasedAt: "2026-09-01T00:00:00.000Z" })],
      [span({ employeeId: "a", startKnown: false }), span({ employeeId: "b" })],
      [span({ employeeId: "z", assignedAt: "2026-09-10T06:00:00.000Z" }), span({ employeeId: "y", assignedAt: "2026-09-10T06:00:00.000Z" })],
    ];
    for (const spans of cases) {
      expect(pickVehicleDriverOnDay(spans, from, to, "fb")?.employeeId ?? null).toBe(driverOfVehicleOnDay(spans, from, to, "fb"));
    }
  });
});
