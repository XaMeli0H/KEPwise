import { describe, expect, it } from "vitest";
import {
  SUMMARY_VERSION, decisionsChanged, deltaOf, monthColumn, parseSummary, previousMonths, snapshotState,
  type MonthSummarySnapshot,
} from "./month-summary";

/** Минимальный корректный снимок. */
function valid(): MonthSummarySnapshot {
  return {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 1000, liveFills: 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0,
      overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
    },
    counts: { violations: 0, peopleWithViolations: 0 },
    prevMonthHadSnapshot: false,
    people: [],
    outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
    fleet: { product: "diesel", median: null, estimated: false, groups: [] },
    data: { objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
    decisions: [],
  };
}

// t1, t2, t3 → возрастающие настоящие метки времени.
const STAMPS: Record<string, string> = {
  t1: "2026-11-01T10:00:00Z", t2: "2026-11-02T10:00:00Z", t3: "2026-11-03T10:00:00Z",
};
function ev(id: string, kind: string, details: Record<string, unknown>) {
  return { id, kind, actor_id: "u1", created_at: STAMPS[id], reason: null, details } as never;
}
const closed = (id: string, details: Record<string, unknown>) => ev(id, "closed", details);
const reopened = (id: string) => ev(id, "reopened", {});

describe("previousMonths", () => {
  it("переходит через границу года", () => {
    expect(previousMonths("2026-01", 3)).toEqual(["2025-12", "2025-11", "2025-10"]);
    expect(previousMonths("2026-01", 2)).toEqual(["2025-12", "2025-11"]);
    expect(previousMonths("2026-05", 1)).toEqual(["2026-04"]);
    expect(previousMonths("2026-05", 0)).toEqual([]);
  });
});

describe("parseSummary", () => {
  it("отвергает чужое", () => {
    for (const bad of [null, "x", [], {}, { v: 2 }, { ...valid(), v: 2 }, { ...valid(), money: null }, { ...valid(), people: "no" },
      { ...valid(), counts: null }, { ...valid(), decisions: {} }])
      expect(parseSummary(bad)).toBeNull();
    expect(parseSummary(valid())).toEqual(valid());
  });
});

describe("snapshotState", () => {
  it("последний closed решает; без summary — closed_no_summary", () => {
    expect(snapshotState([]).state).toBe("never_closed");
    expect(snapshotState([closed("t1", { summary: valid() }), reopened("t2")]).state).toBe("reopened");
    expect(snapshotState([closed("t1", { summary: valid() }), reopened("t2"), closed("t3", {})]).state).toBe("closed_no_summary");
    expect(snapshotState([closed("t1", {}), closed("t2", { summary: valid(), collected: true })]).state).toBe("snapshot");
    expect(snapshotState([closed("t1", { summary: "мусор" })]).state).toBe("closed_no_summary");
  });
  it("не зависит от порядка прихода и отдаёт событие снимка", () => {
    const s = snapshotState([reopened("t2"), closed("t3", { summary: valid() }), closed("t1", {})]);
    expect(s.state).toBe("snapshot");
    if (s.state === "snapshot") {
      expect(s.event.id).toBe("t3");
      expect(s.summary).toEqual(valid());
    }
  });
});

describe("decisionsChanged", () => {
  it("считает расхождения с нынешними решениями", () => {
    const s = { ...valid(), decisions: [{ id: "a", v: "violation" as const }, { id: "b", v: "ok" as const }] };
    expect(decisionsChanged(s, [{ id: "a", status: "ok", resolved_gone: false }, { id: "b", status: "checked", resolved_gone: false }])).toBe(1);
    expect(decisionsChanged(s, [{ id: "a", status: "open", resolved_gone: false }])).toBe(1);
    expect(decisionsChanged(s, [{ id: "z", status: "violation", resolved_gone: false }])).toBe(1);
    expect(decisionsChanged(s, [{ id: "a", status: "violation", resolved_gone: true }])).toBe(0);
    expect(decisionsChanged(s, [{ id: "z", status: "open", resolved_gone: false }])).toBe(0);
  });
});

describe("monthColumn", () => {
  const snap = snapshotState([closed("t1", { summary: valid() })]);
  it("слова для месяцев без снимка", () => {
    expect(monthColumn("running", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
    expect(monthColumn("in_work", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
    expect(monthColumn("waiting_invoice", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
    expect(monthColumn("ready", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
    expect(monthColumn("reopened", { state: "reopened" })).toEqual({ kind: "word", word: "reopened" });
    expect(monthColumn("closed", { state: "closed_no_summary" })).toEqual({ kind: "word", word: "closed_no_summary" });
    expect(monthColumn("before_start", { state: "never_closed" })).toEqual({ kind: "word", word: "before_start" });
    expect(monthColumn("empty", { state: "never_closed" })).toEqual({ kind: "word", word: "empty" });
  });
  it("статус решает первым", () => {
    expect(monthColumn("reopened", snap)).toEqual({ kind: "word", word: "reopened" });
    expect(monthColumn("closed", snap)).toEqual({ kind: "snapshot", summary: valid() });
    expect(monthColumn("closed", { state: "never_closed" })).toEqual({ kind: "word", word: "closed_no_summary" });
  });
});

describe("deltaOf", () => {
  it("без пары нет разницы", () => {
    expect(deltaOf(100.1, 50.05)).toBe(50.05);
    expect(deltaOf(10, null)).toBeNull();
    expect(deltaOf(null, 10)).toBeNull();
    expect(deltaOf(0, 120)).toBe(-120);
  });
});
