import { describe, expect, it } from "vitest";
import { dfzLeavePath } from "./handover-leave";

describe("dfzLeavePath", () => {
  it("DFZ активен — к блоку Fahrzeugschein", () => {
    expect(dfzLeavePath("v1", { dfzActive: true })).toBe("/fleet/v1?dfz=1");
  });
  it("DFZ активен и статус удержан — обе отметки", () => {
    expect(dfzLeavePath("v1", { dfzActive: true, statusHeld: true })).toBe("/fleet/v1?dfz=1&held=1");
  });
  it("без DFZ — прежнее поведение (null)", () => {
    expect(dfzLeavePath("v1", {})).toBeNull();
    expect(dfzLeavePath("v1", { statusHeld: true })).toBeNull();
    expect(dfzLeavePath("v1", { dfzActive: false })).toBeNull();
  });
});
