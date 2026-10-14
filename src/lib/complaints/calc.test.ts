import { describe, expect, it } from "vitest";
import { isResolved } from "./calc";

describe("isResolved", () => {
  it("true only when internal status is resolved", () => {
    expect(isResolved("resolved")).toBe(true);
    expect(isResolved("open")).toBe(false);
    expect(isResolved("in_progress")).toBe(false);
  });
});
