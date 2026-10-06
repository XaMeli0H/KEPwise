import { describe, expect, it } from "vitest";
import { inScope } from "./export-scope";

// Выгрузка по одному праву «Отчёты»: строка — только если её машина или карта в локациях читателя.
describe("inScope", () => {
  const subjects = { vehicles: new Set(["v-here"]), cards: new Set(["c-here"]) };
  it("машина или карта своей локации — строка в выгрузке", () => {
    expect(inScope(subjects, { vehicle_id: "v-here", card_id: "c-other" })).toBe(true);
    expect(inScope(subjects, { vehicle_id: "v-other", card_id: "c-here" })).toBe(true);
  });
  it("ручная привязка к машине своей локации тоже считается", () => {
    expect(inScope(subjects, { vehicle_id: null, vehicle_override_id: "v-here", card_id: null })).toBe(true);
  });
  it("чужая машина и чужая карта — строки нет", () => {
    expect(inScope(subjects, { vehicle_id: "v-other", card_id: "c-other" })).toBe(false);
  });
  it("незнакомая карта без машины — отнести не к чему, строки нет", () => {
    expect(inScope(subjects, { vehicle_id: null, card_id: null })).toBe(false);
  });
});
