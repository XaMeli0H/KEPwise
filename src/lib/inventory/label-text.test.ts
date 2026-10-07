import { describe, expect, it } from "vitest";
import { numberFontSize, numberLines, shortName, splitNumber } from "./label-text";

describe("shortName", () => {
  it("короткое название остаётся как есть, пробелы схлопываются", () => {
    expect(shortName("  Laptop   Dell ", 20)).toBe("Laptop Dell");
  });
  it("длинное режется на границе слова и получает многоточие", () => {
    expect(shortName("Bürostuhl ergonomisch schwarz mit Armlehnen", 24)).toBe("Bürostuhl ergonomisch…");
  });
  it("без пробелов режется жёстко, но не длиннее предела", () => {
    const s = shortName("A".repeat(60), 20);
    expect(Array.from(s).length).toBeLessThanOrEqual(20);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("numberFontSize", () => {
  it("короткий номер — базовый размер", () => {
    expect(numberFontSize("INV-00001", 200, 15)).toBe(15);
  });
  it("длинный номер ужимается, но не мельче 6 pt", () => {
    expect(numberFontSize("X".repeat(40), 100, 15)).toBeLessThan(15);
    expect(numberFontSize("X".repeat(400), 100, 15)).toBe(6);
  });
});

describe("numberLines", () => {
  it("номер из программы — одна строка", () => {
    expect(numberLines("INV-00001", 58)).toEqual(["INV-00001"]);
  });
  it("длинный собственный номер — две строки, перенос после дефиса ближе к середине", () => {
    expect(numberLines("BÜRO-ABTEILUNG-2024-0042", 58)).toEqual(["BÜRO-ABTEILUNG-", "2024-0042"]);
  });
  it("без знаков переноса — пополам, и склейка даёт исходный номер", () => {
    const lines = numberLines("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 58);
    expect(lines).toHaveLength(2);
    expect(lines.join("")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  });
});

describe("splitNumber", () => {
  it("перенос после знака ближе к середине, склейка даёт номер", () => {
    expect(splitNumber("BÜRO-ABTEILUNG-2024-0042")).toEqual(["BÜRO-ABTEILUNG-", "2024-0042"]);
    expect(splitNumber("ABCDEF").join("")).toBe("ABCDEF");
  });
});
