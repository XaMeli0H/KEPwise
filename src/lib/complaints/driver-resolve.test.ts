import { describe, expect, it } from "vitest";
import { nameRefKeys } from "@/lib/import/name-keys";
import { resolveComplaintDriver, type EvidenceRow, type ResolveDriverInput } from "./driver-resolve";

const ON = "2026-10-06";

function row(p: Partial<EvidenceRow> & Pick<EvidenceRow, "employee_id" | "source">): EvidenceRow {
  return {
    full_name: `Name ${p.employee_id}`,
    is_active: true,
    tour_number: "101",
    logged_at: null,
    absent: false,
    event: null,
    ...p,
  };
}

function index(people: Record<string, string>): {
  nameIndex: Map<string, string[]>;
  people: Map<string, { fullName: string; isActive: boolean }>;
} {
  const nameIndex = new Map<string, string[]>();
  const map = new Map<string, { fullName: string; isActive: boolean }>();
  for (const [id, name] of Object.entries(people)) {
    map.set(id, { fullName: name, isActive: true });
    for (const k of nameRefKeys(name)) nameIndex.set(k, [...(nameIndex.get(k) ?? []), id]);
  }
  return { nameIndex, people: map };
}

function run(over: Partial<ResolveDriverInput>) {
  return resolveComplaintDriver({
    on: ON,
    byReceivedDate: false,
    nameIndex: new Map(),
    people: new Map(),
    evidence: [],
    ...over,
  });
}

describe("resolveComplaintDriver", () => {
  it("gls name, single match", () => {
    const r = run({ clientName: "Braun, Peter", ...index({ e1: "Peter Braun", e2: "Anna Kurz" }) });
    expect(r.driverId).toBe("e1");
    expect(r.source).toBe("client_name");
    expect(r.needsCheck).toBe(false);
    expect(r.candidates).toEqual([
      { employeeId: "e1", fullName: "Peter Braun", reason: "client_name", absent: false, inactive: false },
    ]);
  });

  it("gls name ambiguous (two employees same key)", () => {
    const r = run({ clientName: "Peter Braun", ...index({ e1: "Peter Braun", e2: "Braun Peter" }) });
    expect(r.driverId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([
      ["e1", "client_name"],
      ["e2", "client_name"],
    ]);
  });

  it('garbage name "N/A" / "Jo"', () => {
    const idx = index({ e1: "N/A", e2: "Jo" });
    const evidence = [row({ employee_id: "e3", source: "plan" })];
    for (const clientName of ["N/A", "Jo", "-", "J. K"]) {
      const r = run({ clientName, ...idx, evidence });
      expect(r.driverId).toBe("e3");
      expect(r.source).toBe("plan");
      expect(r.candidates.some((c) => c.reason === "client_name")).toBe(false);
    }
  });

  it("plan replacement wins over regular", () => {
    const r = run({
      evidence: [
        row({ employee_id: "reg", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "sub", source: "plan" }),
      ],
    });
    expect(r.driverId).toBe("sub");
    expect(r.source).toBe("plan");
    expect(r.needsCheck).toBe(false);
  });

  it("plan + flex_help same tour-day", () => {
    const r = run({
      evidence: [
        row({ employee_id: "sub", source: "plan" }),
        row({ employee_id: "flex", source: "flex_help" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.together).toBe(true);
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([
      ["sub", "plan"],
      ["flex", "flex_help"],
    ]);
  });

  it("regular_logged: assigned before date, nothing after", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
      ],
    });
    expect(r.driverId).toBe("a");
    expect(r.source).toBe("regular_logged");
    expect(r.needsCheck).toBe(false);
    expect(r.together).toBe(false);
  });

  it("renamed tour, regular changed after date", () => {
    const r = run({
      evidence: [
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-10T08:00:00Z" }),
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
      ],
    });
    expect(r.driverId).toBe("a");
    expect(r.source).toBe("regular_logged");
  });

  it("unassigned before date leaves the tour without a known driver", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "a", source: "regular_logged", event: "unassigned", logged_at: "2026-09-20T08:00:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.candidates).toEqual([]);
  });

  it("events only after date", () => {
    const r = run({
      evidence: [
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-10T08:00:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates).toEqual([]);
  });

  it("assigned on the delivery day", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-06T14:00:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.together).toBe(false);
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([
      ["a", "same_day_change"],
      ["b", "same_day_change"],
    ]);
  });

  it("event day is taken in the company time zone, not UTC", () => {
    // 22:30 UTC on 05.10 is 00:30 on 06.10 in Berlin — the delivery day itself.
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-05T22:30:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.candidates.map((c) => c.reason)).toEqual(["same_day_change", "same_day_change"]);
    // In UTC the same event is the day before — b drove.
    const utc = run({
      timeZone: "UTC",
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-05T22:30:00Z" }),
      ],
    });
    expect(utc.driverId).toBe("b");
  });

  it("no events at all → regular_current", () => {
    const r = run({ evidence: [row({ employee_id: "c", source: "regular_current" })] });
    expect(r.driverId).toBe("c");
    expect(r.source).toBe("regular_current");
    expect(r.needsCheck).toBe(true);
  });

  it("two tour numbers point to different people", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "plan", tour_number: "101" }),
        row({ employee_id: "b", source: "plan", tour_number: "202" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.together).toBe(false);
    expect(r.candidates.map((c) => [c.employeeId, c.tourNumber])).toEqual([
      ["a", "101"],
      ["b", "202"],
    ]);
  });

  it("two tour numbers agree on one person", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "plan", tour_number: "101" }),
        row({ employee_id: "a", source: "regular_current", tour_number: "202" }),
      ],
    });
    expect(r.driverId).toBe("a");
    expect(r.source).toBe("plan");
    expect(r.needsCheck).toBe(false);
  });

  it("byReceivedDate", () => {
    const evidence = [row({ employee_id: "sub", source: "plan" })];
    expect(run({ evidence, byReceivedDate: true }).needsCheck).toBe(true);
    const g = run({ clientName: "Peter Braun", ...index({ e1: "Peter Braun" }), byReceivedDate: true });
    expect(g.driverId).toBe("e1");
    expect(g.needsCheck).toBe(true);
  });

  it("absent flag passes through to candidate", () => {
    const r = run({
      evidence: [
        row({
          employee_id: "a",
          source: "regular_logged",
          event: "assigned",
          logged_at: "2026-09-01T08:00:00Z",
          absent: true,
          is_active: false,
        }),
      ],
    });
    expect(r.candidates[0]).toMatchObject({ employeeId: "a", absent: true, inactive: true, tourNumber: "101" });
    expect(r.driverId).toBe("a");
    expect(r.needsCheck).toBe(true);
  });

  it("gls name contradicting the tour evidence → candidates only", () => {
    const r = run({
      clientName: "Peter Braun",
      ...index({ e1: "Peter Braun" }),
      evidence: [row({ employee_id: "sub", source: "plan" })],
    });
    expect(r.driverId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.needsCheck).toBe(true);
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([
      ["e1", "client_name"],
      ["sub", "plan"],
    ]);
  });

  it("gls name agreeing with the tour → client_name, carries tourNumber", () => {
    const r = run({
      clientName: "Peter Braun",
      ...index({ sub: "Peter Braun" }),
      evidence: [row({ employee_id: "sub", source: "plan", tour_number: "303" })],
    });
    expect(r.driverId).toBe("sub");
    expect(r.source).toBe("client_name");
    expect(r.needsCheck).toBe(false);
    expect(r.candidates).toEqual([
      { employeeId: "sub", fullName: "Peter Braun", reason: "client_name", tourNumber: "303", absent: false, inactive: false },
    ]);
  });

  it("gls name picks one of two on the tour-day (plan + flex_help)", () => {
    const evidence = [
      row({ employee_id: "sub", source: "plan" }),
      row({ employee_id: "flex", source: "flex_help" }),
    ];
    const r = run({ clientName: "Peter Braun", ...index({ sub: "Peter Braun" }), evidence });
    expect(r.driverId).toBe("sub");
    expect(r.source).toBe("client_name");
    expect(r.needsCheck).toBe(true);
    expect(r.together).toBe(true);
    expect(r.candidates.map((c) => [c.employeeId, c.reason, c.tourNumber])).toEqual([
      ["sub", "client_name", "101"],
      ["flex", "flex_help", "101"],
    ]);

    const other = run({ clientName: "Anna Kurz", ...index({ e9: "Anna Kurz" }), evidence });
    expect(other.driverId).toBeNull();
    expect(other.source).toBeNull();
    expect(other.needsCheck).toBe(true);
    expect(other.candidates.map((c) => c.employeeId)).toEqual(["e9", "sub", "flex"]);
  });

  it("gls name picks one of the same-day change candidates", () => {
    const r = run({
      clientName: "Peter Braun",
      ...index({ b: "Peter Braun" }),
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "b", source: "regular_logged", event: "assigned", logged_at: "2026-10-06T14:00:00Z" }),
      ],
    });
    expect(r.driverId).toBe("b");
    expect(r.source).toBe("client_name");
    expect(r.needsCheck).toBe(true);
  });

  it("unassigned-only on the delivery day", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "a", source: "regular_logged", event: "unassigned", logged_at: "2026-10-06T15:00:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.needsCheck).toBe(true);
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([["a", "same_day_change"]]);
  });

  it("single person re-assigned on the day", () => {
    const r = run({
      evidence: [
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-09-01T08:00:00Z" }),
        row({ employee_id: "a", source: "regular_logged", event: "assigned", logged_at: "2026-10-06T09:00:00Z" }),
      ],
    });
    expect(r.driverId).toBeNull();
    expect(r.needsCheck).toBe(true);
    expect(r.candidates.map((c) => [c.employeeId, c.reason])).toEqual([["a", "same_day_change"]]);
  });

  it("nothing at all", () => {
    expect(run({})).toEqual({ driverId: null, source: null, needsCheck: false, candidates: [], together: false });
  });
});
