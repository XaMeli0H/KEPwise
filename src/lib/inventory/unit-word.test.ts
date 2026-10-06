// Единица при числе согласуется по правилам локали (QA M8: «6 набор», «3 пачка»).
import { describe, expect, it } from "vitest";
import { t, type Locale } from "@/lib/i18n/messages";
import { qtyWithUnit, unitWord } from "./labels";
import { ITEM_UNITS } from "@/types/inventory";

const tr = (locale: Locale) => (k: string) => t(locale, k);

describe("unitWord / qtyWithUnit", () => {
  it("по-русски склоняет: 1 набор, 3 набора, 6 наборов, 1,5 набора; сокращения не меняются", () => {
    expect(qtyWithUnit(1, "set", "ru", tr("ru"))).toBe("1 набор");
    expect(qtyWithUnit(3, "set", "ru", tr("ru"))).toBe("3 набора");
    expect(qtyWithUnit(6, "set", "ru", tr("ru"))).toBe("6 наборов");
    expect(qtyWithUnit(1.5, "roll", "ru", tr("ru"))).toBe("1,5 рулона");
    expect(qtyWithUnit(5, "ream", "ru", tr("ru"))).toBe("5 пачек");
    expect(unitWord(21, "pair", "ru", tr("ru"))).toBe("пара");
    expect(unitWord(7, "pcs", "ru", tr("ru"))).toBe("шт.");
  });

  it("по-немецки и по-польски тоже, «Stück» и «Ries» не меняются", () => {
    expect(unitWord(1, "roll", "de", tr("de"))).toBe("Rolle");
    expect(unitWord(2, "roll", "de", tr("de"))).toBe("Rollen");
    expect(unitWord(2, "pcs", "de", tr("de"))).toBe("Stück");
    expect(unitWord(5, "ream", "pl", tr("pl"))).toBe("ryz");
    expect(unitWord(20, "roll", "ro", tr("ro"))).toBe("de role");
  });

  it("у каждой единицы в каждой локали есть форма для любого числа", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      for (const unit of ITEM_UNITS) {
        for (const n of [0, 1, 2, 5, 11, 22, 1.5]) {
          const w = unitWord(n, unit, locale, tr(locale));
          expect(w, `${locale} ${unit} ${n}`).toMatch(/\S/);
          expect(w).not.toMatch(/^invUnit|[:;]/);
        }
      }
    }
  });
});
