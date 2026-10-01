import { describe, expect, it } from "vitest";
import { ADDRESS_CASES } from "./address-cases";
import { isGermanPostalCode, splitAddressLine } from "./address";

describe("splitAddressLine — общие строки с SQL split_address_line (215)", () => {
  it.each(ADDRESS_CASES)("$input", ({ input, street, postalCode, city }) => {
    const r = splitAddressLine(input);
    expect({ street: r.street, postalCode: r.postalCode, city: r.city }).toEqual({ street, postalCode, city });
    expect(r.parsed).toBe(postalCode !== "");
  });

  it("null/undefined как пустая строка", () => {
    expect(splitAddressLine(null as unknown as string)).toEqual({ street: "", postalCode: "", city: "", parsed: false });
  });
});

describe("isGermanPostalCode", () => {
  it("ровно пять цифр", () => {
    expect(isGermanPostalCode("07548")).toBe(true);
    expect(isGermanPostalCode("7548")).toBe(false);
    expect(isGermanPostalCode("075481")).toBe(false);
    expect(isGermanPostalCode("D-07548")).toBe(false);
    expect(isGermanPostalCode(" 07548")).toBe(false);
    expect(isGermanPostalCode("")).toBe(false);
  });
});
