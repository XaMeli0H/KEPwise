import { describe, expect, it } from "vitest";
import { matchPlates, plateMissingFromFleet, samePlate } from "./plate-picker";

const plates = ["B-KW 1234", "B-KW 5678", "HH-AB 12", "M-XY 9912"];

describe("samePlate", () => {
  it("не различает регистр, пробелы и дефисы", () => {
    expect(samePlate("b kw1234", "B-KW 1234")).toBe(true);
    expect(samePlate("B-KW 1234", "B-KW 1235")).toBe(false);
  });
  it("пустое с пустым — не один номер", () => {
    expect(samePlate("", " - ")).toBe(false);
  });
});

describe("matchPlates", () => {
  it("пустой ввод — все подсказки", () => {
    expect(matchPlates(plates, "  ")).toEqual(plates);
  });
  it("фильтр по ключу номера: регистр, пробел и дефис не мешают", () => {
    expect(matchPlates(plates, "bkw")).toEqual(["B-KW 1234", "B-KW 5678"]);
    expect(matchPlates(plates, "b-kw 56")).toEqual(["B-KW 5678"]);
  });
  it("сначала начинающиеся с введённого, потом содержащие", () => {
    expect(matchPlates(["X 12", "12 Y"], "12")).toEqual(["12 Y", "X 12"]);
  });
  it("выбранный целиком номер — снова весь список, выбранный первым", () => {
    expect(matchPlates(plates, "hh ab 12")).toEqual(["HH-AB 12", "B-KW 1234", "B-KW 5678", "M-XY 9912"]);
  });
  it("нет совпадений — пусто", () => {
    expect(matchPlates(plates, "ZZ")).toEqual([]);
  });
});

describe("plateMissingFromFleet", () => {
  it("номер из автопарка в любом написании — не пометка", () => {
    expect(plateMissingFromFleet(plates, "bkw 1234")).toBe(false);
  });
  it("номера нет в автопарке — пометка", () => {
    expect(plateMissingFromFleet(plates, "B-KW 999")).toBe(true);
  });
  it("пустое поле — не пометка; пустой автопарк и номер — пометка", () => {
    expect(plateMissingFromFleet(plates, " ")).toBe(false);
    expect(plateMissingFromFleet([], "B-KW 1")).toBe(true);
  });
});
