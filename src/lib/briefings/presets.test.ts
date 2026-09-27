// Справочник обязательных инструктажей: состав годового цикла не должен
// разъехаться с типами и словарём при добавлении темы.
import { describe, it, expect } from "vitest";
import {
  BRIEFING_PRESETS,
  HIRING_CATEGORIES,
  MANDATORY_CATEGORIES,
  isHiringTopic,
  isMandatory,
  mandatoryFor,
  presetFor,
  repeatsAnnually,
} from "./presets";
import { BRIEFING_CATEGORY_KEY } from "./labels";
import { BRIEFING_CATEGORIES } from "@/types/database";

describe("BRIEFING_PRESETS", () => {
  it("обязательных тем пять: четыре для всех и тема 8 для водителей", () => {
    expect(BRIEFING_PRESETS).toHaveLength(5);
    expect(BRIEFING_PRESETS.map((p) => p.no)).toEqual([1, 2, 3, 4, 5]);
  });

  it("mandatoryFor: водителю 5, офису и «другому» — 4, Vorarbeiter — 4 (28.09, п. 4)", () => {
    expect(mandatoryFor("driver")).toHaveLength(5);
    expect(mandatoryFor("driver")).toContain("fahrer_jahresunterweisung");
    expect(mandatoryFor("office")).toHaveLength(4);
    expect(mandatoryFor("other")).toHaveLength(4);
    expect(mandatoryFor("foreman")).not.toContain("fahrer_jahresunterweisung");
  });

  it("тема 8 — годовая и в приём не входит (28.09, п. 3)", () => {
    expect(repeatsAnnually("fahrer_jahresunterweisung")).toBe(true);
    expect(isHiringTopic("fahrer_jahresunterweisung")).toBe(false);
    expect(HIRING_CATEGORIES).toEqual(["gesamtunterweisung", "datenschutz", "gleichbehandlung", "ausweispflicht"]);
  });

  it("каждая тема существует в типах и имеет подпись в словаре", () => {
    for (const p of BRIEFING_PRESETS) {
      expect(BRIEFING_CATEGORIES).toContain(p.category);
      // Подпись берётся из общей карты: иначе экран и PDF назовут тему по-разному.
      expect(BRIEFING_CATEGORY_KEY[p.category]).toBe(p.titleKey);
    }
  });

  it("у каждой темы названы нормы — без них человек не поймёт, зачем это", () => {
    for (const p of BRIEFING_PRESETS) {
      expect(p.law.trim().length).toBeGreaterThan(0);
      expect(p.contentKey).toMatch(/^briefingPreset/);
    }
  });

  it("темы не повторяются", () => {
    expect(new Set(MANDATORY_CATEGORIES).size).toBe(MANDATORY_CATEGORIES.length);
  });

  it("обязательные отличимы от своих: свой инструктаж обязательным не считается", () => {
    expect(isMandatory("gesamtunterweisung")).toBe(true);
    expect(isMandatory("datenschutz")).toBe(true);
    // Прежние темы остались для «своего» инструктажа и старых ведомостей.
    expect(isMandatory("ladungssicherung")).toBe(false);
    expect(isMandatory("gefahrstoffe")).toBe(false);
  });

  it("повторяется только общий инструктаж, остальные три — при приёме", () => {
    // Решение владельца: годовой цикл у первой темы, темы 2–4 проводятся один
    // раз при приёме на работу. Требовать их повтора программа не должна.
    expect(repeatsAnnually("gesamtunterweisung")).toBe(true);
    expect(repeatsAnnually("datenschutz")).toBe(false);
    expect(repeatsAnnually("gleichbehandlung")).toBe(false);
    expect(repeatsAnnually("ausweispflicht")).toBe(false);
  });

  it("своя тема считается повторяющейся: фирма завела её, значит проводит", () => {
    expect(repeatsAnnually("ladungssicherung")).toBe(true);
    expect(repeatsAnnually("gefahrstoffe")).toBe(true);
  });

  it("presetFor находит тему и молчит на чужой", () => {
    expect(presetFor("ausweispflicht")?.no).toBe(4);
    expect(presetFor("brandschutz")).toBeUndefined();
  });
});
