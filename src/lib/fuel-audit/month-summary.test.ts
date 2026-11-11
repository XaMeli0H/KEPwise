import { describe, expect, it } from "vitest";
import {
  SUMMARY_VERSION, decisionsChanged, deltaOf, monthColumn, parseSummary, previousMonths, snapshotState,
  type MonthSummarySnapshot,
} from "./month-summary";
import type { FuelAuditMonthEvent } from "@/types/database";

/** Минимальный корректный снимок. */
function valid(): MonthSummarySnapshot {
  return {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 1000, liveFills: 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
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

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";

function person() {
  return { key: `emp:${U1}`, kind: "person", refId: U1, cardNumber: null, cardIds: [U2], vehicleIds: [U3], violations: 1, fills: 2, liters: 3, netEur: 4, streak: 1, findingIds: [U1] };
}
const group = () => ({ key: "diesel|mb|sprinter|van", make: "Mercedes-Benz", model: "Sprinter", vehicleType: "van", size: 3, median: 10.5 });

// t1, t2, t3 → возрастающие настоящие метки времени.
const STAMPS: Record<string, string> = {
  t1: "2026-11-01T10:00:00Z", t2: "2026-11-02T10:00:00Z", t3: "2026-11-03T10:00:00Z",
};
function ev(id: string, kind: string, details: Record<string, unknown>) {
  return { id, kind, actor_id: "u1", created_at: STAMPS[id], reason: null, details } as unknown as FuelAuditMonthEvent;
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
      { ...valid(), counts: null }, { ...valid(), decisions: {} },
      { ...valid(), data: undefined }, { ...valid(), fleet: null }, { ...valid(), outcome: "x" }, { ...valid(), money: {} },
      { ...valid(), money: { ...valid().money, overNorm: null } },
      { ...valid(), money: { ...valid().money, spentNet: Infinity } },
      { ...valid(), decisions: [null] }, { ...valid(), people: [null] },
      { ...valid(), people: [{ ...person(), key: undefined }] },
      { ...valid(), decisions: [{ id: U1, v: "maybe" }] }])
      expect(parseSummary(bad)).toBeNull();
    expect(parseSummary(valid())).toEqual(valid());
    const full = { ...valid(), people: [person()], decisions: [{ id: U1, v: "ok" }] };
    expect(parseSummary(full)).toEqual(full);
  });

  it("отвергает неизвестные перечисления: вид блока, состояние и номер половины", () => {
    const halves = (h: unknown) => ({ ...valid(), data: { ...valid().data, halves: [h] } });
    expect(parseSummary(halves({ half: 1, state: "open" }))).not.toBeNull();
    expect(parseSummary(halves({ half: 1, state: "lost" }))).toBeNull();
    expect(parseSummary(halves({ half: 3, state: "matches" }))).toBeNull();
    expect(parseSummary(halves({ half: "1", state: "matches" }))).toBeNull();
    expect(parseSummary({ ...valid(), people: [{ ...person(), kind: "team" }] })).toBeNull();
    expect(parseSummary({ ...valid(), people: [{ ...person(), kind: undefined }] })).toBeNull();
  });

  it("отвергает id не в виде uuid в каждом списке id", () => {
    const bad = "1; drop table x";
    for (const p of [
      { ...person(), refId: bad }, { ...person(), refId: 5 },
      { ...person(), cardIds: [U1, bad] }, { ...person(), vehicleIds: [bad] }, { ...person(), findingIds: [bad] },
      { ...person(), cardNumber: 7001 },
    ]) expect(parseSummary({ ...valid(), people: [p] })).toBeNull();
    expect(parseSummary({ ...valid(), decisions: [{ id: bad, v: "ok" }] })).toBeNull();
    // refId null и номер карты вне реестра — можно.
    expect(parseSummary({ ...valid(), people: [{ ...person(), key: "cardnum:7001", kind: "card", refId: null, cardNumber: "7001" }] })).not.toBeNull();
  });

  it("парк и данные: типы полей, группы целиком", () => {
    const fleet = (f: Record<string, unknown>) => ({ ...valid(), fleet: { ...valid().fleet, ...f } });
    expect(parseSummary(fleet({ groups: [group()] }))).not.toBeNull();
    expect(parseSummary(fleet({ groups: [{ ...group(), median: null }] }))).not.toBeNull();
    for (const bad of [
      { product: 1 }, { median: "9" }, { median: NaN }, { estimated: "no" },
      { groups: [{ ...group(), make: null }] }, { groups: [{ ...group(), size: "3" }] }, { groups: [{ ...group(), median: "x" }] },
      { groups: [{ ...group(), key: undefined }] }, { groups: [{ ...group(), vehicleType: 2 }] },
    ]) expect(parseSummary(fleet(bad))).toBeNull();
    const data = (d: Record<string, unknown>) => ({ ...valid(), data: { ...valid().data, ...d } });
    expect(parseSummary(data({ objectionDeadline: "2026-12-05" }))).not.toBeNull();
    for (const bad of [{ objectionDeadline: 5 }, { kmReadings: "1" }, { manualBound: Infinity }, { noConsumption: undefined }])
      expect(parseSummary(data(bad))).toBeNull();
  });

  it("снимок без violationUnpricedFills (первые снимки) читается с нулём; не число — отказ", () => {
    const old = { ...valid(), money: { ...valid().money } } as Record<string, unknown> & { money: Record<string, unknown> };
    delete old.money.violationUnpricedFills;
    expect(parseSummary(old)?.money.violationUnpricedFills).toBe(0);
    expect(parseSummary({ ...valid(), money: { ...valid().money, violationUnpricedFills: 2 } })?.money.violationUnpricedFills).toBe(2);
    expect(parseSummary({ ...valid(), money: { ...valid().money, violationUnpricedFills: "2" } })).toBeNull();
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
  it("разбитый или чужой снимок не берётся, старый не подставляется", () => {
    expect(snapshotState([closed("t1", { summary: [] })]).state).toBe("closed_no_summary");
    expect(snapshotState([closed("t1", { summary: valid() }), reopened("t2"), closed("t3", { summary: { ...valid(), v: 2 } })]).state)
      .toBe("closed_no_summary");
  });
  it("порядок по моменту времени, а не по тексту", () => {
    const a = { ...closed("t1", { summary: valid() }), created_at: "2026-11-02T10:00:00.5+00:00" };
    const b = { ...reopened("t2"), created_at: "2026-11-02T10:00:00.25+00:00" };
    expect(snapshotState([b, a]).state).toBe("snapshot");
    const c = { ...closed("t1", {}), created_at: "2026-11-02T10:00:00+00:00" };
    const d = { ...closed("t2", { summary: valid() }), created_at: "2026-11-02T09:59:59.999999+00:00" };
    expect(snapshotState([c, d]).state).toBe("closed_no_summary");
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
