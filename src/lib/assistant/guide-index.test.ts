import { describe, expect, it } from "vitest";
import { GUIDE, guideSection, guideSectionText, parseGuide } from "./guide-index";

describe("guide-index: разделы", () => {
  it("находит не меньше 40 разделов и ни один не длиннее 15 000 знаков", () => {
    expect(GUIDE.sections.length).toBeGreaterThanOrEqual(40);
    const tooLong = GUIDE.sections.filter((s) => s.text.length > 15_000).map((s) => `${s.title} (${s.text.length})`);
    expect(tooLong, "разделы без заголовка второго уровня — добавь правило или заголовок в справочник").toEqual([]);
  });
  it.each(["/fuel/audit", "/settings/profile", "/worktime", "/daily/tours", "/inventory/labels"])(
    "маршрут %s разрешается в раздел со своим заголовком", (route) => {
      const s = GUIDE.sections.find((x) => x.route === route);
      expect(s, `нет раздела с маршрутом ${route}`).toBeTruthy();
    });
  it("два уровня: у раздела второго уровня есть parent, у первого — нет", () => {
    expect(GUIDE.sections.some((s) => s.level === 2 && s.parent)).toBe(true);
    expect(GUIDE.sections.filter((s) => s.level === 1).every((s) => s.parent === null)).toBe(true);
  });
  it("раздел ищется по id и по названию без учёта регистра", () => {
    expect(guideSection("ЧТО УМЕЮ Я САМ")?.title).toMatch(/ЧТО УМЕЮ Я САМ/);
    expect(guideSection("что умею я сам")).toBe(guideSection("ЧТО УМЕЮ Я САМ"));
    expect(guideSectionText("АССИСТЕНТ И ДАННЫЕ ФИРМЫ")).toContain("Steuer-ID");
    expect(guideSectionText("нет такого")).toBe("");
  });
  it("куски в границах 300–7 000 знаков и знают раздел", () => {
    const sizes = GUIDE.chunks.map((c) => c.text.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(7_000);
    expect(GUIDE.chunks.filter((c) => c.text.length < 300).length).toBeLessThanOrEqual(3); // хвосты разделов
    expect(GUIDE.chunks.every((c) => GUIDE.sections.some((s) => s.id === c.section))).toBe(true);
  });
  it("parseGuide на маленьком тексте: заголовок экрана, подзаголовок списка, введение", () => {
    const g = parseGuide("Вступление.\n\nТУРЫ (/daily/tours) — список.\nтекст\n- АРХИВ (/daily/tours/archive) — архив.\nещё\n═══ ПРАВИЛА ═══\nправило.");
    expect(g.sections.map((s) => [s.id, s.level, s.route])).toEqual([
      ["intro", 1, null], ["daily-tours", 1, "/daily/tours"], ["daily-tours-archive", 2, "/daily/tours/archive"], ["pravila", 1, null],
    ]);
    expect(g.sections[2].parent).toBe("daily-tours");
  });
});
