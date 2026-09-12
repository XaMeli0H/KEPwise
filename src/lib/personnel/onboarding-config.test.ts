import { describe, expect, it } from "vitest";
import { applicableItems, progressFor, type OnboardingItemDef } from "./onboarding-config";

function def(key: string, patch: Partial<OnboardingItemDef> = {}): OnboardingItemDef {
  return { key, active: true, ...patch };
}

describe("applicableItems", () => {
  it("каждый пункт положен каждому — должностей больше нет", () => {
    const defs = [def("contract"), def("scanner"), def("tour")];
    expect(applicableItems(defs).map((d) => d.key)).toEqual(["contract", "scanner", "tour"]);
  });

  it("выключенный пункт не применим никому", () => {
    const defs = [def("scanner", { active: false }), def("tour")];
    expect(applicableItems(defs).map((d) => d.key)).toEqual(["tour"]);
  });

  it("сохраняет порядок из настроек компании", () => {
    // Порядок задаёт конфигуратор, и в карточке он должен быть тот же:
    // человек сверяет список глазами, а не ищет пункт заново каждый раз.
    const defs = [def("tour"), def("contract"), def("card")];
    expect(applicableItems(defs).map((d) => d.key)).toEqual(["tour", "contract", "card"]);
  });
});

describe("progressFor", () => {
  it("считает знаменателем пункты компании, а не восемь", () => {
    const items = [def("contract"), def("id")];
    const p = progressFor({ contract: "2026-09-01", id: true }, items);
    expect(p).toEqual({ done: 2, total: 2, percent: 100, missing: [] });
  });

  it("отметки по удалённым пунктам не считаются, но и не мешают", () => {
    // Старый «training» удалён шаблоном 125: его отметка лежит в jsonb, а в
    // счётчик не попадает — ни в done, ни в total.
    const items = [def("contract"), def("docs")];
    const p = progressFor({ contract: true, training: true }, items);
    expect(p).toEqual({ done: 1, total: 2, percent: 50, missing: ["docs"] });
  });

  it("пустое значение — не выполнено", () => {
    const items = [def("contract"), def("id"), def("tour")];
    const p = progressFor({ contract: "", id: null, tour: false }, items);
    expect(p.done).toBe(0);
    expect(p.missing).toEqual(["contract", "id", "tour"]);
  });

  it("ноль пунктов — 100%, а не деление на ноль", () => {
    expect(progressFor({}, [])).toEqual({ done: 0, total: 0, percent: 100, missing: [] });
  });
});
