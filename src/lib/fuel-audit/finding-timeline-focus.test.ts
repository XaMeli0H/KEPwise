import { describe, expect, it } from "vitest";
import { buildTimeline, timelineFocus, type TimelineInput } from "./finding-timeline";

// Своя хронология у каждого вида нарушения (замечание владельца 08.12): только связанные
// события, причина — обведена.

const TZ = "Europe/Berlin";
const V = "v1";
const E = "e1";

function input(over: Partial<TimelineInput> = {}): TimelineInput {
  return {
    tz: TZ,
    window: { from: "2026-11-04", to: "2026-11-04" },
    plates: new Map([[V, "KW BL 83"]]),
    names: new Map([[E, "Ivan Petrov"]]),
    refuels: [{ occurred_at: "2026-11-04T08:00:00Z", vehicle_id: V, liters: 40, product: "diesel", station: "Aral" }],
    statuses: [{ vehicle_id: V, previous_status: "active", new_status: "in_maintenance", created_at: "2026-11-03T09:00:00Z" }],
    handovers: [],
    repairs: [{ vehicle_id: V, to_stage: "in_progress", reason: "", created_at: "2026-11-03T09:00:00Z", title: "Bremsen" }],
    assignments: [{ vehicle_id: V, employee_id: E, assigned_at: "2026-11-01T06:00:00Z", released_at: null, start_known: true }],
    cardHandovers: [{ action: "issued", employee_id: E, occurred_on: "2026-11-02", created_at: "2026-11-02T06:00:00Z" }],
    absences: [{ employee_id: E, starts_on: "2026-11-04", ends_on: "2026-11-05" }],
    readings: [],
    ...over,
  };
}

const kinds = (focus: TimelineInput["focus"]) => [...new Set(buildTimeline(input({ focus })).map((e) => e.kind))].sort();

describe("timelineFocus", () => {
  it("каждое правило — в свою ленту", () => {
    expect(timelineFocus("A1")).toBe("drivers");
    expect(timelineFocus("A2", "no_tank")).toBe("drivers");
    expect(timelineFocus("A9")).toBe("drivers");
    expect(timelineFocus("A6")).toBe("workday");
    expect(timelineFocus("A7")).toBe("offroad");
    expect(timelineFocus("P", "not_growing")).toBe("odometer");
    expect(timelineFocus("K", "readings")).toBe("odometer");
    expect(timelineFocus("K", "plan_gaps")).toBe("month");
    expect(timelineFocus("N")).toBe("month");
    expect(timelineFocus("A10")).toBe("price");
    expect(timelineFocus("Z99")).toBe("all");
  });
});

describe("buildTimeline с фокусом", () => {
  it("«кто ездил»: без ремонта и статусов", () => {
    expect(kinds("drivers")).toEqual(["absent", "assigned", "cardIssued", "refuel"]);
  });

  it("«не на ходу»: ремонт, статус и пробел, без карты и отсутствий; причина — заправка и статус", () => {
    const t = buildTimeline(input({ focus: "offroad" }));
    expect([...new Set(t.map((e) => e.kind))].sort()).toEqual(["assigned", "gap", "refuel", "repair", "status"]);
    expect(t.filter((e) => e.cause).map((e) => e.kind).sort()).toEqual(["refuel", "status"]);
  });

  it("«нерабочий день»: отсутствие в день заправки — тоже причина", () => {
    const t = buildTimeline(input({ focus: "workday" }));
    expect(t.find((e) => e.kind === "absent")?.cause).toBe(true);
    const away = buildTimeline(input({ focus: "workday", absences: [{ employee_id: E, starts_on: "2026-11-06", ends_on: "2026-11-07" }] }));
    expect(away.find((e) => e.kind === "absent")?.cause).toBe(false);
  });

  it("«за месяц»: заправок в ленте нет — они перечислены выше", () => {
    expect(kinds("month")).not.toContain("refuel");
    expect(kinds("month")).toContain("repair");
  });

  it("«одометр»: показания в ленте, красные — концы отрезка; заправка не причина", () => {
    const t = buildTimeline(input({
      focus: "odometer",
      readings: [
        { vehicle_id: V, odometer: 120000, recorded_at: "2026-11-01T10:00:00Z" },
        { vehicle_id: V, odometer: 120500, recorded_at: "2026-11-03T10:00:00Z" },
        { vehicle_id: V, odometer: 120000, recorded_at: "2026-11-05T10:00:00Z" },
      ],
      causeAt: ["2026-11-03T10:00:00+00:00", "2026-11-05T10:00:00Z"],
    }));
    const r = t.filter((e) => e.kind === "reading");
    expect(r.map((e) => e.cause)).toEqual([false, true, true]);
    expect(t.find((e) => e.kind === "refuel")?.cause).toBe(false);
  });

  it("«нет цены»: только сама заправка", () => {
    expect(kinds("price")).toEqual(["refuel"]);
  });

  it("без фокуса — всё, как раньше", () => {
    expect(kinds(undefined)).toEqual(["absent", "assigned", "cardIssued", "gap", "refuel", "repair", "status"]);
  });
});
