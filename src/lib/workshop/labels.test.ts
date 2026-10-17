// Подписи категорий склада и причин ремонта (263): у каждого значения есть ключ во всех
// шести языках, немецкие якоря — как решил владелец, снятая «Расходники» читается как «Прочее».
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory } from "@/types/database";
import { shownCategory, WS_CATEGORY_ICON, WS_CATEGORY_KEY } from "./labels";
import { REPAIR_CAUSE_KEY, REPAIR_CAUSES, repairCauseKey } from "./repair-cause";

const dict = (l: string) => messages[l as keyof typeof messages] as Record<string, string>;

describe("категории склада", () => {
  it("у каждой категории (и снятой) ключ есть во всех языках и иконка", () => {
    for (const c of [...WORKSHOP_ITEM_CATEGORIES, "consumables" as WorkshopItemCategory]) {
      for (const l of LOCALES) expect(dict(l)[WS_CATEGORY_KEY[c]], `${l}:${c}`).toBeTruthy();
      expect(WS_CATEGORY_ICON[c]).toBeTruthy();
    }
  });

  it("немецкие подписи — решение владельца", () => {
    const de = WORKSHOP_ITEM_CATEGORIES.map((c) => dict("de")[WS_CATEGORY_KEY[c]]);
    expect(de).toEqual(["Reifen", "Bremsen", "Öle & Flüssigkeiten", "Filterelemente", "Fahrwerk", "Motor", "Elektrik", "Sonstiges"]);
  });

  it("русские подписи — родные слова, не немецкие", () => {
    const ru = WORKSHOP_ITEM_CATEGORIES.map((c) => dict("ru")[WS_CATEGORY_KEY[c]]);
    expect(ru).toEqual(["Шины", "Колодки и тормоза", "Масла и жидкости", "Фильтры", "Ходовая часть", "Двигатель", "Электрика", "Прочее"]);
  });

  it("«Расходники» сняты: в форме нет, показываются как «Прочее»", () => {
    expect(WORKSHOP_ITEM_CATEGORIES).not.toContain("consumables");
    expect(shownCategory("consumables")).toBe("other");
    expect(shownCategory("tires")).toBe("tires");
    expect(WS_CATEGORY_KEY.consumables).toBe(WS_CATEGORY_KEY.other);
  });
});

describe("причины ремонта", () => {
  it("четыре в порядке формы; подписи во всех языках", () => {
    expect(REPAIR_CAUSES).toEqual(["breakdown", "maintenance", "wear", "accident"]);
    for (const c of REPAIR_CAUSES) for (const l of LOCALES) expect(dict(l)[REPAIR_CAUSE_KEY[c]], `${l}:${c}`).toBeTruthy();
  });

  it("de и ru — как решил владелец", () => {
    expect(REPAIR_CAUSES.map((c) => dict("de")[REPAIR_CAUSE_KEY[c]])).toEqual(["Reparatur", "Wartung", "Verschleiß", "Unfall"]);
    expect(REPAIR_CAUSES.map((c) => dict("ru")[REPAIR_CAUSE_KEY[c]])).toEqual(["Ремонт", "Обслуживание", "Износ", "Авария"]);
  });

  it("незнакомое значение — подпись «Ремонт», а не сырой код", () => {
    expect(repairCauseKey("mystery")).toBe("repairCauseBreakdown");
    expect(repairCauseKey(null)).toBe("repairCauseBreakdown");
    expect(repairCauseKey("wear")).toBe("repairCauseWear");
  });
});
