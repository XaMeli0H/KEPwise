import { describe, expect, it } from "vitest";
import { parseAmount } from "./amount";

describe("parseAmount", () => {
  it("читает обычное число", () => {
    expect(parseAmount("450")).toBe(450);
    expect(parseAmount("450.5")).toBe(450.5);
  });

  it("читает немецкую запись, как её копируют из письма страховой", () => {
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1 234,50")).toBe(1234.5);
    expect(parseAmount("89,90 €")).toBe(89.9);
  });

  it("тысячи с копейками в обеих записях", () => {
    expect(parseAmount("1.234")).toBe(1234);
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1,234.56")).toBe(1234.56);
  });

  it("знак валюты спереди не мешает", () => {
    expect(parseAmount("€ 89,90")).toBe(89.9);
    expect(parseAmount("€1200")).toBe(1200);
  });

  it("немецкий прочерк вместо копеек — это ровная сумма", () => {
    expect(parseAmount("500,-")).toBe(500);
    expect(parseAmount("1.200,–")).toBe(1200);
  });

  it("ноль — это ноль, а не пустота", () => {
    // Франшиза 0 € бывает и означает «без франшизы».
    expect(parseAmount("0")).toBe(0);
  });

  it("пусто и невнятное — null", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount("keine Angabe")).toBeNull();
  });

  it("отрицательную сумму не берём — её не примет и база", () => {
    expect(parseAmount("-100")).toBeNull();
  });
});
