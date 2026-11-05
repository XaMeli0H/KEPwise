import { describe, expect, it } from "vitest";
import { toE164, waMeUrl } from "./whatsapp";

describe("toE164", () => {
  it("national 0 -> +49", () => expect(toE164("0176 1234567")).toBe("+491761234567"));
  it("plus", () => expect(toE164("+40 721 555 555")).toBe("+40721555555"));
  it("00 prefix", () => expect(toE164("0049 176 1234567")).toBe("+491761234567"));
  it("punctuation", () => expect(toE164("(0176) 123-45.67")).toBe("+491761234567"));
  it("custom default country", () => expect(toE164("0721 555 555", "+40")).toBe("+40721555555"));
  it("two numbers / letters -> null", () => {
    expect(toE164("0176 123 / WA 0721 55")).toBeNull();
    expect(toE164("0176 1234567, 0721 555555")).toBeNull();
    expect(toE164("+49176 +49721")).toBeNull();
    expect(toE164("abc")).toBeNull();
  });
  it("too short / too long / no prefix -> null", () => {
    expect(toE164("123")).toBeNull();
    expect(toE164("+1234567890123456")).toBeNull();
    expect(toE164("1761234567")).toBeNull();
  });
});

describe("waMeUrl", () => {
  it("encodes", () => expect(waMeUrl("+491761234567", "a b")).toBe("https://wa.me/491761234567?text=a%20b"));
});
