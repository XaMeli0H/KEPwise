import { describe, expect, it } from "vitest";
import { insuranceFields, parseAmount } from "./insurance";

describe("parseAmount", () => {
  it("reads a plain number", () => {
    expect(parseAmount("450")).toBe(450);
    expect(parseAmount("450.5")).toBe(450.5);
  });

  it("reads the German notation people copy from an insurance letter", () => {
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1 234,50")).toBe(1234.5);
    expect(parseAmount("89,90 €")).toBe(89.9);
  });

  it("returns null for empty or unparseable input", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
    expect(parseAmount("keine Angabe")).toBeNull();
  });

  it("refuses a negative amount — the database rejects it too", () => {
    expect(parseAmount("-100")).toBeNull();
  });
});

describe("insuranceFields", () => {
  const raw = {
    insurance_kind: "vollkasko",
    deductible: "500",
    premium: "89,90",
    premium_period: "month",
  };

  it("keeps the insurance details on an insurance document", () => {
    expect(insuranceFields("insurance", raw)).toEqual({
      insurance_kind: "vollkasko",
      deductible: 500,
      premium: 89.9,
      premium_period: "month",
    });
  });

  it("clears them when the document is not an insurance one", () => {
    // Человек сменил тип документа со «Страховка» на «Лизинг» — старые суммы
    // остаться не должны, иначе в базе живут данные без владельца.
    expect(insuranceFields("leasing", raw)).toEqual({
      insurance_kind: null,
      deductible: null,
      premium: null,
      premium_period: null,
    });
  });

  it("rejects an unknown policy kind instead of writing it", () => {
    expect(insuranceFields("insurance", { ...raw, insurance_kind: "kasko" }).insurance_kind).toBeNull();
  });

  it("defaults the period to a year when a price is given without one", () => {
    const out = insuranceFields("insurance", { ...raw, premium_period: "" });
    expect(out.premium_period).toBe("year");
  });

  it("leaves no period when there is no price", () => {
    const out = insuranceFields("insurance", { ...raw, premium: "", premium_period: "" });
    expect(out.premium).toBeNull();
    expect(out.premium_period).toBeNull();
  });
});
