import { describe, expect, it } from "vitest";
import { countRoleView, countScopeSummary, expectedHiddenFor, reviewStateFor } from "./count-roles";

const SUED = "p-sued";
const HALLE = "p-halle";
const ZENTRALE = "p-zentrale";
const BUERO = "p-buero";

const SCOPE = [SUED, HALLE, ZENTRALE, BUERO];

const lines = [
  { id: "l1", place_id: HALLE },
  { id: "l2", place_id: BUERO },
  { id: "l3", place_id: null },
];

describe("countRoleView", () => {
  it("counter cannot close", () => {
    const v = countRoleView({ role: "counter", fullView: false }, lines, new Set([SUED, HALLE]), SCOPE);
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
    const v = countRoleView({ role: "viewer", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]), SCOPE);
    expect(v.canOpenProtocol).toBe(true);
    expect(v.canCount).toBe(false);
    expect(v.canClose).toBe(false);
    expect(v.lines.map((l) => l.id)).toEqual(["l1", "l2", "l3"]);
  });

  it("leader leads, closes, signs and annuls", () => {
    const v = countRoleView({ role: "leader", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]), SCOPE);
    expect(v).toMatchObject({ canCount: true, canLead: true, canClose: true, canSign: true, canAnnul: true, canOpenProtocol: true });
    expect(v.lines).toHaveLength(3);
  });

  it("counter with full view still has no leader buttons (no edit on some place)", () => {
    const v = countRoleView({ role: "counter", fullView: true }, lines, new Set([SUED, HALLE, ZENTRALE, BUERO]), SCOPE);
    expect(v.canLead || v.canClose || v.canSign || v.canAnnul).toBe(false);
    expect(v.canOpenProtocol).toBe(true);
    expect(v.lines).toHaveLength(3);
  });
});

describe("countRoleView — нечего считать", () => {
  it("counter who sees no place of the count cannot count", () => {
    const v = countRoleView({ role: "counter", fullView: false }, [], new Set(["p-west"]), SCOPE);
    expect(v.canCount).toBe(false);
    expect(v.lines).toEqual([]);
  });

  it("old count over the whole location: any visible place is enough", () => {
    expect(countRoleView({ role: "counter", fullView: false }, [], new Set([SUED]), null).canCount).toBe(true);
  });
});

describe("expectedHiddenFor", () => {
  const open = { blind_stock: true, status: "review" };
  it("blind count hides expected from a counter on the review page", () => {
    expect(expectedHiddenFor(open, "counter", false)).toBe(true);
    expect(expectedHiddenFor(open, "viewer", false)).toBe(true);
  });
  it("leader sees expected on review, but not on the count screen", () => {
    expect(expectedHiddenFor(open, "leader", false)).toBe(false);
    expect(expectedHiddenFor(open, "leader", true)).toBe(true);
  });
  it("closed or not blind — nothing hidden off the count screen", () => {
    expect(expectedHiddenFor({ blind_stock: true, status: "closed" }, "counter", false)).toBe(false);
    expect(expectedHiddenFor({ blind_stock: false, status: "counting" }, "counter", false)).toBe(false);
  });
});

describe("reviewStateFor", () => {
  const stock = { item_kind: "stock", source: "snapshot" };
  it("hidden expected: no shortage/surplus/ok label for a stock line", () => {
    expect(reviewStateFor(stock, "missing", true)).toBeNull();
    expect(reviewStateFor(stock, "surplus", true)).toBeNull();
    expect(reviewStateFor(stock, "ok", true)).toBeNull();
    expect(reviewStateFor(stock, "open", true)).toBe("open");
    expect(reviewStateFor(stock, "conflict", true)).toBe("conflict");
  });
  it("pieces and visible expected keep their state", () => {
    expect(reviewStateFor({ item_kind: "piece", source: "snapshot" }, "missing", true)).toBe("missing");
    expect(reviewStateFor(stock, "missing", false)).toBe("missing");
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
