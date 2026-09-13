import { describe, expect, it } from "vitest";
import { canonicalMake, normalizeMakeModel, splitMake } from "./make-normalize";

describe("normalizeMakeModel — марка и модель из того, что пишут люди", () => {
  it("сокращения и варианты написания → каноническая марка", () => {
    expect(canonicalMake("MB")).toBe("Mercedes-Benz");
    expect(canonicalMake("mercedes benz")).toBe("Mercedes-Benz");
    expect(canonicalMake("Mercedes-Benz")).toBe("Mercedes-Benz");
    expect(canonicalMake("vw")).toBe("Volkswagen");
    expect(canonicalMake("V.W.")).toBe("Volkswagen");
    expect(canonicalMake("man")).toBe("MAN");
    expect(canonicalMake("Citroen")).toBe("Citroën");
    expect(canonicalMake("BYD")).toBeNull();
    expect(canonicalMake("")).toBeNull();
  });
  it("модель, записанная в поле марки, уходит в модель", () => {
    expect(normalizeMakeModel("MB Sprinter", "")).toEqual({ make: "Mercedes-Benz", model: "Sprinter" });
    expect(normalizeMakeModel("VW T6", null)).toEqual({ make: "Volkswagen", model: "T6" });
    expect(normalizeMakeModel("MAN TGE", "")).toEqual({ make: "MAN", model: "TGE" });
    expect(normalizeMakeModel("Mercedes Benz eSprinter", "")).toEqual({ make: "Mercedes-Benz", model: "eSprinter" });
  });
  it("модель уже заполнена: не дублируем, хвост спереди только если его нет в модели", () => {
    expect(normalizeMakeModel("MB Sprinter", "Sprinter")).toEqual({ make: "Mercedes-Benz", model: "Sprinter" });
    expect(normalizeMakeModel("MB Sprinter", "sprinter 316")).toEqual({ make: "Mercedes-Benz", model: "sprinter 316" });
    expect(normalizeMakeModel("MAN TGE", "3.140")).toEqual({ make: "MAN", model: "TGE 3.140" });
    expect(normalizeMakeModel("Ford", "Transit")).toEqual({ make: "Ford", model: "Transit" });
  });
  it("модель начинается с той же марки — марку срезаем, не удваиваем", () => {
    expect(normalizeMakeModel("VW Crafter", "VW Crafter")).toEqual({ make: "Volkswagen", model: "Crafter" });
    expect(normalizeMakeModel("Ford Transit", "Ford Transit Custom")).toEqual({ make: "Ford", model: "Transit Custom" });
    expect(normalizeMakeModel("MB Sprinter", "Mercedes-Benz Sprinter 316")).toEqual({
      make: "Mercedes-Benz",
      model: "Sprinter 316",
    });
    expect(normalizeMakeModel("Ford", "Ford Transit")).toEqual({ make: "Ford", model: "Transit" });
    expect(normalizeMakeModel("Mercedes", "Mercedes Benz Vito")).toEqual({ make: "Mercedes-Benz", model: "Vito" });
    // Чужая марка в модели — не наше дело; повторный прогон ничего не меняет.
    expect(normalizeMakeModel("Ford", "VW Crafter")).toEqual({ make: "Ford", model: "VW Crafter" });
    expect(normalizeMakeModel("Volkswagen", "Crafter")).toEqual({ make: "Volkswagen", model: "Crafter" });
  });
  it("неизвестная марка остаётся как есть, вместе с хвостом", () => {
    expect(normalizeMakeModel("BYD ETP3", "")).toEqual({ make: "BYD ETP3", model: "" });
    expect(splitMake("Tesla").known).toBe(false);
    expect(normalizeMakeModel("", "")).toEqual({ make: "", model: "" });
  });
  it("«MAN» не ловит слова, начинающиеся на man", () => {
    expect(canonicalMake("Manitou")).toBeNull();
    expect(normalizeMakeModel("Manitou MT", "").make).toBe("Manitou MT");
  });
});
