import { describe, expect, it } from "vitest";
import { isIsoDate, isUuid, parseInvoiceTotal, parseMoney, parseNetPrice } from "./validate";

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

describe("parseMoney: немецкий формат суммы", () => {
  it("точка — разряды, запятая — дробь", () => {
    expect(parseMoney("1.234,56")).toBe(1234.56);
    expect(parseMoney("1 234,56")).toBe(1234.56);
    expect(parseMoney("1.234.567,89")).toBe(1234567.89);
  });

  it("английский формат тоже понимает — решает последний разделитель", () => {
    expect(parseMoney("1234.56")).toBe(1234.56);
    expect(parseMoney("1,234.56")).toBe(1234.56);
    expect(parseMoney("1234.5")).toBe(1234.5);
    expect(parseMoney("1234,56")).toBe(1234.56);
  });

  it("одиночная группа из трёх цифр — разряды: «1.234» это 1234, а не 1,23 €", () => {
    expect(parseMoney("1.234")).toBe(1234);
    expect(parseMoney("1.234.567")).toBe(1234567);
  });

  it("«12,345» — тоже разряды: иначе тихо теряется множитель 1000, а суммы с тремя знаками не бывает", () => {
    expect(parseMoney("12,345")).toBe(12345);
  });

  it("ведущий ноль группой не бывает — «0,005» это дробь", () => {
    expect(parseMoney("0,005")).toBe(0.01);
  });

  it("разделители вперемешку без смысла и мусор — отказ, а не молчаливое число", () => {
    expect(parseMoney("1.234.56")).toBeNull();
    expect(parseMoney("1,23,45")).toBeNull();
    expect(parseMoney("сто евро")).toBeNull();
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });
});

describe("parseInvoiceTotal", () => {
  it("ноль не итог счёта: его не отличить от «счёта нет»", () => {
    expect(parseInvoiceTotal(0)).toBeNull();
    expect(parseInvoiceTotal("0")).toBeNull();
    expect(parseInvoiceTotal("0,00")).toBeNull();
    expect(parseInvoiceTotal("0,004")).toBeNull(); // округляется в ноль
  });

  it("остальное — как parseMoney", () => {
    expect(parseInvoiceTotal("1.234,56")).toBe(1234.56);
    expect(parseInvoiceTotal(680)).toBe(680);
    expect(parseInvoiceTotal(-1)).toBeNull();
    expect(parseInvoiceTotal("abc")).toBeNull();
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
