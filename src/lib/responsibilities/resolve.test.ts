import { describe, it, expect } from "vitest";
import { resolveResponsible, responsibilityMap } from "./resolve";

const rows = [
  { category: "fleet" as const, member_id: "m-fleet" },
  { category: "claims" as const, member_id: "m-claims" },
];

describe("resolveResponsible", () => {
  it("returns the explicit responsible member for a category", () => {
    expect(resolveResponsible("fleet", rows, "admin")).toBe("m-fleet");
    expect(resolveResponsible("claims", rows, "admin")).toBe("m-claims");
  });

  it("falls back to admin when no responsible is set", () => {
    expect(resolveResponsible("inspection", rows, "admin")).toBe("admin");
  });

  it("returns null when neither responsible nor admin fallback exists", () => {
    expect(resolveResponsible("inspection", rows, null)).toBeNull();
  });
});

describe("responsibilityMap", () => {
  it("maps category to member_id", () => {
    expect(responsibilityMap(rows)).toEqual({ fleet: "m-fleet", claims: "m-claims" });
  });

  it("returns empty object for no rows", () => {
    expect(responsibilityMap([])).toEqual({});
  });
});
