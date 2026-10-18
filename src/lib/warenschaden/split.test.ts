import { describe, expect, it } from "vitest";
import { splitAmounts, validateSplit } from "./split";

describe("splitAmounts", () => {
  it("half — фирме округление вверх, водителю остаток", () => {
    expect(splitAmounts(74.99, "half")).toEqual({ companyEur: 37.5, driverEur: 37.49 });
  });
  it("company / driver — всё на одного", () => {
    expect(splitAmounts(74.99, "company")).toEqual({ companyEur: 74.99, driverEur: 0 });
    expect(splitAmounts(74.99, "driver")).toEqual({ companyEur: 0, driverEur: 74.99 });
  });
  it("custom — сумма фирмы как есть, без хвоста float", () => {
    expect(splitAmounts(74.99, "custom", 20)).toEqual({ companyEur: 20, driverEur: 54.99 });
  });
});

describe("validateSplit", () => {
  const ok = { faultRequired: true, hasDriver: true };
  it("нет суммы", () => {
    expect(validateSplit(null, { preset: "company" }, ok)).toBe("warenschaden_amount_required");
    expect(validateSplit(0, { preset: "company" }, ok)).toBe("warenschaden_amount_required");
  });
  it("custom вне [0, сумма]", () => {
    expect(validateSplit(74.99, { preset: "custom", companyEur: 80 }, ok)).toBe("warenschaden_split_mismatch");
    expect(validateSplit(74.99, { preset: "custom", companyEur: -1 }, ok)).toBe("warenschaden_split_mismatch");
  });
  it("доля водителя без водителя", () => {
    expect(validateSplit(50, { preset: "driver", faultLevel: "gross" }, { ...ok, hasDriver: false })).toBe(
      "warenschaden_no_driver_share",
    );
  });
  it("доля водителя без степени вины", () => {
    expect(validateSplit(50, { preset: "half" }, ok)).toBe("warenschaden_fault_required");
    expect(validateSplit(50, { preset: "half" }, { ...ok, faultRequired: false })).toBeNull();
  });
  it("всё на фирму — вина не нужна", () => {
    expect(validateSplit(50, { preset: "company" }, ok)).toBeNull();
  });
});
