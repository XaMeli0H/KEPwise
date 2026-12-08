import { describe, expect, it } from "vitest";
import { buildTimeline, timelineRange, TIMELINE_MAX, type TimelineInput } from "./finding-timeline";

const TZ = "Europe/Berlin";
const V = "v1";
const E = "e1";

function input(over: Partial<TimelineInput> = {}): TimelineInput {
  return {
    tz: TZ,
    window: { from: "2026-11-04", to: "2026-11-04" },
    plates: new Map([[V, "KW BL 83"], ["v2", "KW BL 62"]]),
    names: new Map([[E, "Ivan Petrov"], ["e2", "Anna Weber"]]),
    refuels: [],
    statuses: [],
    handovers: [],
    repairs: [],
    assignments: [],
    cardHandovers: [],
    absences: [],
    ...over,
  };
}

describe("timelineRange", () => {
  it("неделя до и после окна, полночь по Берлину", () => {
    const r = timelineRange({ from: "2026-11-04", to: "2026-11-04" }, TZ);
    expect(r.from).toBe("2026-10-28");
    expect(r.to).toBe("2026-11-11");
    expect(r.fromAt).toBe("2026-10-27T23:00:00.000Z");
    expect(r.toAt).toBe("2026-11-11T23:00:00.000Z");
  });
});

describe("buildTimeline", () => {
  it("пример владельца: 3-го в сервис, 4-го заправка, 5-го выдана водителю — по порядку", () => {
    const t = buildTimeline(input({
      refuels: [{ occurred_at: "2026-11-04T08:00:00Z", vehicle_id: V, liters: 40, product: "diesel", station: "Aral" }],
      statuses: [{ vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-11-03T09:00:00Z" }],
      handovers: [{ vehicle_id: V, submitted_at: "2026-11-05T07:00:00Z", from_employee_id: null, to_employee_id: E }],
      repairs: [{ vehicle_id: V, to_stage: "done", reason: "handover", created_at: "2026-11-05T07:00:00Z" }],
    }));
    expect(t.map((e) => e.kind)).toEqual(["status", "refuel", "gap", "repair", "handover"]);
    // Заправка в ремонте, на ход машина вернулась актом на следующий день.
    const g = t[2];
    expect(g.kind === "gap" && g.returnedAt).toBe("2026-11-05T07:00:00Z");
    const h = t[4];
    expect(h.kind === "handover" && h.to).toBe("Ivan Petrov");
    const r = t[3];
    expect(r.kind === "repair" && r.byHandover).toBe(true);
    // Одна машина — номер у строк не повторяем.
    expect(t.every((e) => e.plate === null)).toBe(true);
  });

  it("статус и акт до начала хронологии — последней строкой «раньше», старее — нет", () => {
    const t = buildTimeline(input({
      statuses: [
        { vehicle_id: V, previous_status: null, new_status: "active", created_at: "2026-09-01T09:00:00Z" },
        { vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-10-01T09:00:00Z" },
      ],
      handovers: [
        { vehicle_id: V, submitted_at: "2026-08-01T07:00:00Z", from_employee_id: null, to_employee_id: "e2" },
        { vehicle_id: V, submitted_at: "2026-09-15T07:00:00Z", from_employee_id: "e2", to_employee_id: null },
      ],
    }));
    expect(t).toHaveLength(2);
    expect(t.every((e) => e.earlier)).toBe(true);
    expect(t[0].kind === "handover" && t[0].from).toBe("Anna Weber");
    expect(t[1].kind === "status" && t[1].to).toBe("in_maintenance");
  });

  it("события вне хронологии после неё не попадают", () => {
    const t = buildTimeline(input({
      statuses: [{ vehicle_id: V, previous_status: "active", new_status: "at_base", created_at: "2026-11-20T09:00:00Z" }],
      repairs: [{ vehicle_id: V, to_stage: "new", reason: "", created_at: "2026-10-01T09:00:00Z" }],
    }));
    expect(t).toEqual([]);
  });

  it("закрепление: начало только известное, снятие — если в хронологии", () => {
    const t = buildTimeline(input({
      assignments: [
        { vehicle_id: V, employee_id: E, assigned_at: "2026-11-02T06:00:00Z", released_at: "2026-11-06T06:00:00Z", start_known: true },
        { vehicle_id: V, employee_id: "e2", assigned_at: "2026-11-06T06:00:00Z", released_at: null, start_known: false },
      ],
    }));
    expect(t.map((e) => [e.kind, "name" in e ? e.name : ""])).toEqual([
      ["assigned", "Ivan Petrov"],
      ["released", "Ivan Petrov"],
    ]);
  });

  it("карта и отсутствие — строкой на день; отсутствие без причины, начатое раньше — «раньше»", () => {
    const t = buildTimeline(input({
      cardHandovers: [{ action: "issued", employee_id: E, occurred_on: "2026-11-02", created_at: "2026-11-02T10:00:00Z" }],
      absences: [
        { employee_id: E, starts_on: "2026-10-20", ends_on: "2026-11-01" },
        { employee_id: "e2", starts_on: "2026-11-05", ends_on: null },
        { employee_id: "e2", starts_on: "2026-10-01", ends_on: "2026-10-10" },
      ],
    }));
    expect(t.map((e) => e.kind)).toEqual(["absent", "cardIssued", "absent"]);
    expect(t[0].earlier).toBe(true);
    expect(t[0].allDay).toBe(true);
    expect(t[1].at).toBe("2026-11-01T23:00:00.000Z");
    const open = t[2];
    expect(open.kind === "absent" && open.until).toBe(null);
    expect(Object.keys(open)).not.toContain("reason");
  });

  it("две машины — у строк номер", () => {
    const t = buildTimeline(input({
      statuses: [
        { vehicle_id: V, previous_status: "active", new_status: "at_base", created_at: "2026-11-03T09:00:00Z" },
        { vehicle_id: "v2", previous_status: "at_base", new_status: "active", created_at: "2026-11-03T10:00:00Z" },
      ],
    }));
    expect(t.map((e) => e.plate)).toEqual(["KW BL 83", "KW BL 62"]);
  });

  it("длинный список режется с начала, заправки находки остаются все", () => {
    const statuses = Array.from({ length: TIMELINE_MAX }, (_, i) => ({
      vehicle_id: V,
      previous_status: "active" as const,
      new_status: "at_base" as const,
      created_at: new Date(Date.parse("2026-10-29T00:00:00Z") + i * 3_600_000).toISOString(),
    }));
    const refuels = Array.from({ length: 5 }, (_, i) => ({
      occurred_at: `2026-10-28T0${i}:30:00Z`, vehicle_id: V, liters: 30, product: "diesel" as const, station: "Aral",
    }));
    const t = buildTimeline(input({ statuses, refuels }));
    expect(t).toHaveLength(TIMELINE_MAX);
    expect(t.filter((e) => e.kind === "refuel")).toHaveLength(5);
  });

  it("пробел в данных: заправка «в ремонте» без возврата на ход — одна строка после первой такой заправки", () => {
    const t = buildTimeline(input({
      statuses: [{ vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-10-01T09:00:00Z" }],
      refuels: [
        { occurred_at: "2026-11-04T08:00:00Z", vehicle_id: V, liters: 40, product: "diesel", station: "Aral" },
        { occurred_at: "2026-11-05T08:00:00Z", vehicle_id: V, liters: 35, product: "diesel", station: "Aral" },
      ],
    }));
    expect(t.map((e) => e.kind)).toEqual(["status", "refuel", "gap", "refuel"]);
    const g = t[2];
    expect(g.kind === "gap" && g.since).toBe("2026-10-01T09:00:00Z");
    expect(g.kind === "gap" && g.returnedAt).toBe(null);
  });

  it("акт выдачи после ремонта, даже задолго до хронологии, пробела не даёт", () => {
    const t = buildTimeline(input({
      statuses: [{ vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-09-01T09:00:00Z" }],
      handovers: [
        { vehicle_id: V, submitted_at: "2026-09-10T07:00:00Z", from_employee_id: null, to_employee_id: E },
        { vehicle_id: V, submitted_at: "2026-09-20T07:00:00Z", from_employee_id: E, to_employee_id: null },
      ],
      refuels: [{ occurred_at: "2026-11-04T08:00:00Z", vehicle_id: V, liters: 40, product: "diesel", station: "Aral" }],
    }));
    expect(t.some((e) => e.kind === "gap")).toBe(false);
    // Из актов до хронологии показан только последний.
    expect(t.filter((e) => e.kind === "handover")).toHaveLength(1);
  });

  it("машина снова на ходу статусом — пробела нет", () => {
    const t = buildTimeline(input({
      statuses: [
        { vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-11-01T09:00:00Z" },
        { vehicle_id: V, previous_status: "in_maintenance", new_status: "active", created_at: "2026-11-03T09:00:00Z" },
      ],
      refuels: [{ occurred_at: "2026-11-04T08:00:00Z", vehicle_id: V, liters: 40, product: "diesel", station: "Aral" }],
    }));
    expect(t.some((e) => e.kind === "gap")).toBe(false);
  });
});
