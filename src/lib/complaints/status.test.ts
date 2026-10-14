import { describe, it, expect } from "vitest";
import { allowedActions, isClosed } from "./status";

describe("status", () => {
  it("allowedActions", () => {
    expect(allowedActions("open")).toEqual(["answered", "close"]);
    expect(allowedActions("waiting_gls")).toEqual(["close", "reopen"]);
    for (const s of ["resolved", "lost", "no_consequence", "archived"] as const) expect(allowedActions(s)).toEqual(["reopen"]);
  });
  it("isClosed", () => {
    expect(isClosed("open")).toBe(false);
    expect(isClosed("waiting_gls")).toBe(false);
    expect(isClosed("resolved")).toBe(true);
    expect(isClosed("archived")).toBe(true);
  });
});
