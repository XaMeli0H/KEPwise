import { describe, it, expect } from "vitest";
import { allowedActions, isClosed, statusIntent } from "./status";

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

describe("statusIntent (ассистент: желаемый статус → действие)", () => {
  it("open → waiting_gls is «ответ дан»", () => {
    expect(statusIntent("open", "waiting_gls")).toEqual({ action: "answered" });
  });
  it("closing maps the target to a resolution", () => {
    expect(statusIntent("open", "resolved")).toEqual({ action: "close", resolution: "signature" });
    expect(statusIntent("waiting_gls", "lost")).toEqual({ action: "close", resolution: "lost" });
  });
  it("reopen from waiting_gls and from closed", () => {
    expect(statusIntent("waiting_gls", "open")).toEqual({ action: "reopen" });
    expect(statusIntent("lost", "open")).toEqual({ action: "reopen" });
  });
  it("not allowed or no-op → null", () => {
    expect(statusIntent("open", "open")).toBeNull();
    expect(statusIntent("resolved", "lost")).toBeNull();
    expect(statusIntent("waiting_gls", "waiting_gls")).toBeNull();
    expect(statusIntent("archived", "resolved")).toBeNull();
  });
});
