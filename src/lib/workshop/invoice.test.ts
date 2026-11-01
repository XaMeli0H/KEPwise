import { describe, expect, it } from "vitest";
import {
  type MatchItem,
  guessCategory,
  mapUnit,
  matchLineToItem,
  netOfGross,
  nameTokens,
  normalizeInvoice,
  normalizePartNumber,
  reconcileTotals,
  unitConflictsWithItem,
  validateLine,
} from "./invoice";

describe("normalizePartNumber / nameTokens", () => {
  it("артикул: регистр, дефисы, пробелы, точки убираются", () => {
    expect(normalizePartNumber(" 16 955-AB.")).toBe("16955ab");
    expect(normalizePartNumber("A/B C")).toBe("abc");
  });
  it("имя: умлауты раскрыты, короткие слова отброшены", () => {
    expect(nameTokens("Bremsbelagsatz Vorderachse – FEBI")).toEqual(["bremsbelagsatz", "vorderachse", "febi"]);
    expect(nameTokens("Öl 5 l")).toEqual(["oel"]);
  });
});

describe("mapUnit", () => {
  it("складские единицы распознаются", () => {
    expect(mapUnit("Stk")).toEqual({ unit: "pcs", mismatch: false });
    expect(mapUnit("Satz")).toEqual({ unit: "set", mismatch: false });
    expect(mapUnit("l")).toEqual({ unit: "liter", mismatch: false });
    expect(mapUnit("Liter")).toEqual({ unit: "liter", mismatch: false });
  });
  it("чужая единица — pcs + флаг расхождения, а не молча pcs", () => {
    expect(mapUnit("kg")).toEqual({ unit: "pcs", mismatch: true });
    expect(mapUnit("Paar")).toEqual({ unit: "pcs", mismatch: true });
  });
  it("пустое — pcs без флага", () => {
    expect(mapUnit(undefined)).toEqual({ unit: "pcs", mismatch: false });
    expect(mapUnit("")).toEqual({ unit: "pcs", mismatch: false });
  });
});

describe("guessCategory", () => {
  it("известная категория проходит, снятая consumables и мусор → other", () => {
    expect(guessCategory("brakes")).toBe("brakes");
    expect(guessCategory("consumables")).toBe("other");
    expect(guessCategory("Zubehör")).toBe("other");
    expect(guessCategory(null)).toBe("other");
  });
});

describe("netOfGross", () => {
  it("обратно к грубому брутто 19 %", () => {
    expect(netOfGross(119)).toBe(100);
    expect(netOfGross(11.9)).toBe(10);
  });
});

describe("normalizeInvoice", () => {
  it("немецкие числа и дата DD.MM.YYYY; is_goods по умолчанию true", () => {
    const inv = normalizeInvoice({
      supplier: "Autoteile Müller GmbH",
      invoice_number: "4711",
      invoice_date: "10.11.2026",
      totals: { net: "1.234,56", vat: "234,57", gross: "1.469,13" },
      lines: [{ description: "Bremsbeläge", quantity: "4", unit: "Satz", unit_price: "25,00", line_total: "100,00" }],
    });
    expect(inv.invoiceDate).toBe("2026-11-10");
    expect(inv.totals.net).toBe(1234.56);
    expect(inv.lines[0]).toMatchObject({ quantity: 4, unit: "set", unitPriceNet: 25, lineTotalNet: 100, isGoods: true });
  });
  it("prices_are_gross: цены и итог пересчитываются в нетто", () => {
    const inv = normalizeInvoice({
      prices_are_gross: true,
      totals: { net: "119,00", gross: "119,00" },
      lines: [{ description: "X", quantity: 1, unit: "Stk", unit_price: "119,00", line_total: "119,00" }],
    });
    expect(inv.pricesWereGross).toBe(true);
    expect(inv.lines[0].unitPriceNet).toBe(100);
    expect(inv.lines[0].lineTotalNet).toBe(100);
    expect(inv.totals.net).toBe(100);
  });
  it("нетоварная строка помечается is_goods=false", () => {
    const inv = normalizeInvoice({ lines: [{ description: "Versand", quantity: 1, unit: "Stk", is_goods: false }] });
    expect(inv.lines[0].isGoods).toBe(false);
    expect(inv.lines[0].unitPriceNet).toBeNull();
  });
  it("нет цены в строке — null (уйдёт «цена неизвестна»)", () => {
    const inv = normalizeInvoice({ lines: [{ description: "X", quantity: 2, unit: "Stk" }] });
    expect(inv.lines[0].unitPriceNet).toBeNull();
  });
  it("мусор на входе не роняет — пустой счёт", () => {
    expect(normalizeInvoice(null).lines).toEqual([]);
    expect(normalizeInvoice({ lines: "oops" as unknown }).lines).toEqual([]);
  });
});

describe("matchLineToItem", () => {
  const items: MatchItem[] = [
    { id: "a", name: "Bremsbelagsatz Vorderachse – febi", partNumber: "16955", unit: "set", archivedAt: null },
    { id: "b", name: "Motoröl 5W30 5 l", partNumber: "M5W30", unit: "liter", archivedAt: null },
    { id: "c", name: "Motoröl 5W40 5 l", partNumber: "M5W40", unit: "liter", archivedAt: null },
    { id: "old", name: "Bremsbeläge alt", partNumber: "16955", unit: "set", archivedAt: "2026-01-01" },
  ];
  it("точный артикул → к существующей", () => {
    expect(matchLineToItem({ partNumber: "16 955", description: "Bremsbeläge VA" }, items)).toEqual({ mode: "existing", itemId: "a" });
  });
  it("архивную позицию по артикулу не подхватывает", () => {
    // Артикул 16955 есть и у архивной «old» — берём живую «a», не архив.
    expect(matchLineToItem({ partNumber: "16955", description: "x" }, items)).toEqual({ mode: "existing", itemId: "a" });
  });
  it("нет артикула, имя даёт ≥2 токена → предложение (new + suggestionId), не автоподстановка", () => {
    const m = matchLineToItem({ partNumber: "", description: "Motoröl 5W30 Kanister" }, items);
    // motoroel + 5w30 совпали с «Motoröl 5W30 5 l» → предложение, но режим «new»: подтверждают касанием.
    expect(m).toEqual({ mode: "new", suggestionId: "b" });
  });
  it("сокращения и составные слова НЕ дают совпадения (VA↔Vorderachse, Bremsbeläge↔Bremsbelagsatz) → new без предложения", () => {
    // Делят лишь «febi» (1 токен) — безопасно «новая», дубликат лучше ложного слияния.
    // Это предел токенного сопоставления и аргумент решения владельца № 1 (слать имена в ИИ).
    const m = matchLineToItem({ partNumber: "", description: "Bremsbeläge VA febi bilstein" }, items);
    expect(m).toEqual({ mode: "new", suggestionId: null });
  });
  it("5W30 vs 5W40 не сливаются по умолчанию: без артикула это лишь предложение", () => {
    const m = matchLineToItem({ partNumber: "", description: "Motoröl 5W30 5 l" }, items);
    // Предложение может указывать на любой из двух похожих — но режим «new», слияния нет.
    expect(m.mode).toBe("new");
  });
  it("ничего похожего → new без предложения", () => {
    expect(matchLineToItem({ partNumber: "", description: "Scheibenwischwasser" }, items)).toEqual({ mode: "new", suggestionId: null });
  });
});

describe("validateLine", () => {
  const today = "2026-11-01";
  it("нет количества или ноль → qty", () => {
    expect(validateLine({ quantity: null, unit: "pcs", unitPriceNet: 1 }, today, "2026-10-01")).toBe("qty");
    expect(validateLine({ quantity: 0, unit: "pcs", unitPriceNet: 1 }, today, "2026-10-01")).toBe("qty");
  });
  it("дробь для штук → qty_whole, для литров — можно", () => {
    expect(validateLine({ quantity: 0.5, unit: "pcs", unitPriceNet: 1 }, today, "2026-10-01")).toBe("qty_whole");
    expect(validateLine({ quantity: 2.5, unit: "liter", unitPriceNet: 1 }, today, "2026-10-01")).toBeNull();
  });
  it("дата счёта в будущем → date_future", () => {
    expect(validateLine({ quantity: 1, unit: "pcs", unitPriceNet: 1 }, today, "2026-12-01")).toBe("date_future");
  });
  it("нет цены (null) — не ошибка", () => {
    expect(validateLine({ quantity: 1, unit: "pcs", unitPriceNet: null }, today, "2026-10-01")).toBeNull();
  });
});

describe("reconcileTotals", () => {
  const lines = [
    { isGoods: true, lineTotalNet: 100 },
    { isGoods: true, lineTotalNet: 50 },
    { isGoods: false, lineTotalNet: 9.9 }, // Versand — не в сумме даже если отмечен
  ];
  it("сумма отмеченных товарных строк и разница с итогом счёта", () => {
    expect(reconcileTotals(lines, [true, true, true], 150)).toEqual({ sum: 150, diff: 0 });
  });
  it("модель потеряла строку → ненулевая разница", () => {
    expect(reconcileTotals(lines, [true, false, true], 150)).toEqual({ sum: 100, diff: 50 });
  });
  it("нет итога счёта → diff null", () => {
    expect(reconcileTotals(lines, [true, true, false], null)).toEqual({ sum: 150, diff: null });
  });
});

describe("реальные счета LKQ/Stahlgruber (как их отдаёт ИИ)", () => {
  // Lieferschein 116573740: одна строка масла, цена нетто после скидки, дата DD/MM/YYYY.
  it("масло 5W-30 20L, Stk, нетто 151,35; дата 08/10/2026", () => {
    const inv = normalizeInvoice({
      supplier: "LKQ Stahlgruber",
      invoice_number: "116573740",
      invoice_date: "08/10/2026",
      prices_are_gross: false,
      lines: [
        { description: "Motoröl 5W-30 20L Premium Synthetic Heavy Duty Diesel LE", part_number: "05020LE", quantity: 1, unit: "Stk", unit_price: "151,35", line_total: "151,35", is_goods: true, category_guess: "fluids" },
      ],
    });
    // Дата ISO; штуки целые; цена нетто как есть (не пересчитываем — prices_are_gross=false).
    expect(inv.lines[0]).toMatchObject({ partNumber: "05020LE", quantity: 1, unit: "pcs", unitPriceNet: 151.35, lineTotalNet: 151.35, categoryGuess: "fluids", unitMismatch: false });
    expect(inv.invoiceDate).toBe("2026-10-08");
  });

  // Lieferschein 118041158: три строки, количество 3 у первой, цена нетто после скидки.
  it("три строки: сальники и помпа, нетто×кол-во = итог без НДС", () => {
    const inv = normalizeInvoice({
      prices_are_gross: false,
      lines: [
        { description: "Wellendichtring Nockenwelle ELRING", part_number: "897.690", quantity: 3, unit: "Stk", unit_price: "11,35", line_total: "34,05", is_goods: true, category_guess: "engine" },
        { description: "Wasserpumpe INA", part_number: "538 0807 10", quantity: 1, unit: "Stk", unit_price: "67,65", line_total: "67,65", is_goods: true, category_guess: "engine" },
        { description: "Wellendichtring Kurbelwelle ELRING", part_number: "340.290", quantity: 1, unit: "Stk", unit_price: "48,84", line_total: "48,84", is_goods: true, category_guess: "engine" },
      ],
    });
    expect(inv.lines).toHaveLength(3);
    expect(inv.lines[0]).toMatchObject({ quantity: 3, unitPriceNet: 11.35, lineTotalNet: 34.05, unit: "pcs" });
    // Сумма товарных строк сходится с суммой нетто (34.05 + 67.65 + 48.84 = 150.54).
    const r = reconcileTotals(inv.lines, [true, true, true], 150.54);
    expect(r.sum).toBe(150.54);
    expect(r.diff).toBe(0);
  });

  // Rechnung accuzentrale: колонки Einzelpreis/Gesamtpreis + блок Zwischensumme/MwSt/Endsumme.
  it("батарея Exide: нетто 157,56, НДС 29,94, брутто 187,50; дата с точками", () => {
    const inv = normalizeInvoice({
      supplier: "accuzentrale Gera GmbH",
      invoice_number: "2026-12103504",
      invoice_date: "28.10.2026",
      prices_are_gross: false,
      totals: { net: "157,56", vat: "29,94", gross: "187,50" },
      lines: [
        { description: "EXIDE EK960 AGM Pb Starterbatterie 12V 96Ah/C20 - 850A(EN)", part_number: "11000050", quantity: 1, unit: "Stck", unit_price: "157,56", line_total: "157,56", is_goods: true, category_guess: "electrical" },
      ],
    });
    expect(inv.invoiceDate).toBe("2026-10-28");
    expect(inv.totals).toEqual({ net: 157.56, vat: 29.94, gross: 187.5 });
    expect(inv.lines[0]).toMatchObject({ quantity: 1, unit: "pcs", unitPriceNet: 157.56, lineTotalNet: 157.56, categoryGuess: "electrical" });
    // «Stck» (вариант написания «Stk») распознан как штуки, без флага расхождения.
    expect(inv.lines[0].unitMismatch).toBe(false);
  });

  // Артикул с пробелами/точками находит позицию склада по нормализованному совпадению.
  it("артикул «538 0807 10» и «897.690» сопоставляются с позицией по нормализации", () => {
    const stock: MatchItem[] = [
      { id: "pump", name: "Wasserpumpe", partNumber: "538080710", unit: "pcs", archivedAt: null },
      { id: "seal", name: "Wellendichtring", partNumber: "897690", unit: "pcs", archivedAt: null },
    ];
    expect(matchLineToItem({ partNumber: "538 0807 10", description: "Wasserpumpe INA" }, stock)).toEqual({ mode: "existing", itemId: "pump" });
    expect(matchLineToItem({ partNumber: "897.690", description: "Wellendichtring Nockenwelle ELRING" }, stock)).toEqual({ mode: "existing", itemId: "seal" });
  });
});

describe("unitConflictsWithItem", () => {
  it("литры позиции vs штуки счёта — конфликт", () => {
    expect(unitConflictsWithItem({ unit: "pcs" }, { unit: "liter" })).toBe(true);
    expect(unitConflictsWithItem({ unit: "liter" }, { unit: "liter" })).toBe(false);
    expect(unitConflictsWithItem({ unit: "pcs" }, undefined)).toBe(false);
  });
});
