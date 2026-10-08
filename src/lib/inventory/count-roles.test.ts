import { describe, expect, it } from "vitest";
import { countRoleView, countScopeSummary } from "./count-roles";

const SUED = "p-sued";
const HALLE = "p-halle";
const ZENTRALE = "p-zentrale";
const BUERO = "p-buero";

const lines = [
  { id: "l1", place_id: HALLE },
  { id: "l2", place_id: BUERO },
  { id: "l3", place_id: null },
];

describe("countRoleView", () => {
  it("counter cannot close", () => {
    const v = countRoleView({ role: "counter", fullView: false }, lines, new Set([SUED, HALLE]));
    expect(v.canCount).toBe(true);
    expect(v.canLead).toBe(false);
    expect(v.canClose).toBe(false);
    expect(v.canSign).toBe(false);
    expect(v.canAnnul).toBe(false);
    expect(v.canOpenProtocol).toBe(false);
    // Только строки своих мест; строка без места — только при полном виде.
    expect(v.lines.map((l) => l.id)).toEqual(["l1"]);
  });

  it("viewer of all places opens protocol", () => {
    const v = countRoleView({ role: "viewer", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]));
    expect(v.canOpenProtocol).toBe(true);
    expect(v.canCount).toBe(false);
    expect(v.canClose).toBe(false);
    expect(v.lines.map((l) => l.id)).toEqual(["l1", "l2", "l3"]);
  });

  it("leader leads, closes, signs and annuls", () => {
    const v = countRoleView({ role: "leader", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]));
    expect(v).toMatchObject({ canCount: true, canLead: true, canClose: true, canSign: true, canAnnul: true, canOpenProtocol: true });
    expect(v.lines).toHaveLength(3);
  });

  it("counter with full view still has no leader buttons (no edit on some place)", () => {
    const v = countRoleView({ role: "counter", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]));
    expect(v.canLead || v.canClose || v.canSign || v.canAnnul).toBe(false);
    expect(v.canOpenProtocol).toBe(true);
    expect(v.lines).toHaveLength(3);
  });
});

describe("countScopeSummary", () => {
  const rows = [
    { id: SUED, kind: "location" as const, parent_place_id: null },
    { id: HALLE, kind: "room" as const, parent_place_id: SUED },
    { id: "p-garage", kind: "shared" as const, parent_place_id: null },
  ];
  const labels = new Map([
    [SUED, "Depot Süd"],
    [HALLE, "Depot Süd · Halle"],
    ["p-garage", "Garage"],
  ]);

  it("rooms of a counted location fold into it, hidden places are only counted", () => {
    const s = countScopeSummary([SUED, HALLE, "p-garage", ZENTRALE, BUERO], rows, labels);
    expect(s).toEqual({ labels: ["Depot Süd", "Garage"], hidden: 2 });
  });

  it("a single room keeps its full label", () => {
    expect(countScopeSummary([HALLE], rows, labels)).toEqual({ labels: ["Depot Süd · Halle"], hidden: 0 });
  });

  it("no scope (old count, whole location) — nothing to list", () => {
    expect(countScopeSummary(null, rows, labels)).toEqual({ labels: [], hidden: 0 });
  });
});
