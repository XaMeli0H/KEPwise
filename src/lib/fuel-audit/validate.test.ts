import { describe, expect, it } from "vitest";
import { isIsoDate, isUuid, parseMoney, parseNetPrice } from "./validate";

describe("parseNetPrice", () => {
  it("принимает до 4 знаков после запятой — числом и текстом", () => {
    expect(parseNetPrice(1.2345)).toBe(1.2345);
    expect(parseNetPrice("1,2345")).toBe(1.2345);
    expect(parseNetPrice(" 1.5 ")).toBe(1.5);
    expect(parseNetPrice(2)).toBe(2);
  });

  it("не округляет молча пятый знак — отвергает", () => {
    expect(parseNetPrice(1.23456)).toBeNull();
    expect(parseNetPrice("1,23456")).toBeNull();
  });

  it("отвергает ноль, минус, больше 20 и мусор", () => {
    expect(parseNetPrice(0)).toBeNull();
    expect(parseNetPrice(-1.2)).toBeNull();
    expect(parseNetPrice(20.0001)).toBeNull();
    expect(parseNetPrice(20)).toBe(20);
    expect(parseNetPrice(1e-7)).toBeNull();
    expect(parseNetPrice(Number.NaN)).toBeNull();
    expect(parseNetPrice(Infinity)).toBeNull();
    expect(parseNetPrice("abc")).toBeNull();
    expect(parseNetPrice(null)).toBeNull();
  });
});

describe("parseMoney", () => {
  it("округляет до центов по десятичному тексту", () => {
    expect(parseMoney(1.005)).toBe(1.01);
    expect(parseMoney("1234,56")).toBe(1234.56);
    expect(parseMoney(0)).toBe(0);
  });

  it("отвергает минус, бесконечность и переполнение numeric(10,2)", () => {
    expect(parseMoney(-0.01)).toBeNull();
    expect(parseMoney(Infinity)).toBeNull();
    expect(parseMoney(100_000_000)).toBeNull();
    expect(parseMoney(undefined)).toBeNull();
  });
});

describe("isIsoDate / isUuid", () => {
  it("дата должна существовать", () => {
    expect(isIsoDate("2026-09-15")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("15.09.2026")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });

  it("uuid — без учёта регистра, остальное нет", () => {
    expect(isUuid("3F2504E0-4F89-11D3-9A0C-0305E82C3301")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});
