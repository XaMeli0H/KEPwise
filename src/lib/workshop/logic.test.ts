import { describe, expect, it } from "vitest";
import type { CompatibleModel } from "@/types/database";
import { planKey } from "./service-plan";
import {
  liveChecks,
  uvvState,
  daysUntil,
  buildCompatibleModels,
  isLowStock,
  isStockMismatch,
  itemMatchesModelKey,
  needsRestock,
  itemFitsVehicle,
  nextCheckDate,
  modelKey,
  lastReceiptPrice,
  stockBalance,
  olderThanAYear,
  equipmentSummary,
  type UvvState,
} from "./logic";

/** Элемент совместимости как его пишет сервер: ключи по planKey, годы необязательны. */
const cm = (make: string, model: string, years: { year_from?: number; year_to?: number } = {}): CompatibleModel => ({
  make,
  model,
  make_key: planKey(make),
  model_key: planKey(model),
  ...years,
});

describe("stockBalance", () => {
  it("sums incoming minus outgoing", () => {
    expect(
      stockBalance([
        { kind: "in", quantity: 100 },
        { kind: "out", quantity: 40 },
        { kind: "in", quantity: 5 },
      ]),
    ).toBe(65);
  });
  it("handles fractional liters", () => {
    expect(
      stockBalance([
        { kind: "in", quantity: 20.5 },
        { kind: "out", quantity: 0.5 },
      ]),
    ).toBe(20);
  });
  it("is 0 with no movements", () => {
    expect(stockBalance([])).toBe(0);
  });
  it("can go negative (склад догоняет реальность, не блокируем)", () => {
    expect(stockBalance([{ kind: "out", quantity: 3 }])).toBe(-3);
  });
  it("хвост плавающей запятой не даёт ни ложного минуса, ни «−0»: 0.3 − 0.1 − 0.2 = 0", () => {
    const b = stockBalance([
      { kind: "in", quantity: 0.3 },
      { kind: "out", quantity: 0.1 },
      { kind: "out", quantity: 0.2 },
    ]);
    expect(b).toBe(0);
    expect(Object.is(b, -0)).toBe(false);
    expect(stockBalance([{ kind: "in", quantity: 0.1 }, { kind: "in", quantity: 0.2 }])).toBe(0.3);
  });
});

describe("lastReceiptPrice", () => {
  // Журнал приходит новыми сверху — как его читает склад и как сортирует база.
  it("последний приход с ценой; возврат из ремонта ценой закупки не считается (248, repair_part_put_stock)", () => {
    expect(
      lastReceiptPrice([
        { kind: "in", unit_price: 9, repair_part_id: "p1" },
        { kind: "out", unit_price: null, repair_part_id: "p1" },
        { kind: "in", unit_price: 12.5, repair_part_id: null },
        { kind: "in", unit_price: 10, repair_part_id: null },
      ]),
    ).toBe(12.5);
  });
  it("приход без цены пропускается, расход цену не несёт", () => {
    expect(
      lastReceiptPrice([
        { kind: "in", unit_price: null, repair_part_id: null },
        { kind: "out", unit_price: null, repair_part_id: null },
        { kind: "in", unit_price: 7, repair_part_id: null },
      ]),
    ).toBe(7);
  });
  it("закупок с ценой нет — null, даже если был возврат с ценой", () => {
    expect(lastReceiptPrice([{ kind: "in", unit_price: 9, repair_part_id: "p1" }])).toBeNull();
    expect(lastReceiptPrice([])).toBeNull();
  });
});

describe("isLowStock", () => {
  it("true only below a positive minimum", () => {
    expect(isLowStock(2, 4)).toBe(true);
    expect(isLowStock(4, 4)).toBe(false);
    expect(isLowStock(5, 4)).toBe(false);
  });
  it("min 0 means no threshold", () => {
    expect(isLowStock(0, 0)).toBe(false);
    expect(isLowStock(-1, 0)).toBe(false);
  });
});

describe("nextCheckDate", () => {
  it("adds the interval in months", () => {
    expect(nextCheckDate("2026-01-15", 12)).toBe("2027-01-15");
    expect(nextCheckDate("2026-03-01", 6)).toBe("2026-09-01");
  });
  it("clamps month-end overflow (31 Jan + 1 мес не перескакивает в март)", () => {
    expect(nextCheckDate("2026-01-31", 1)).toBe("2026-02-28");
  });
  it("null without interval or without last check", () => {
    expect(nextCheckDate("2026-01-15", null)).toBeNull();
    expect(nextCheckDate(null, 12)).toBeNull();
  });
});

describe("daysUntil", () => {
  it("positive for future, negative for past", () => {
    expect(daysUntil("2026-09-10", "2026-09-01")).toBe(9);
    expect(daysUntil("2026-08-30", "2026-09-01")).toBe(-2);
    expect(daysUntil("2026-09-01", "2026-09-01")).toBe(0);
  });
});

describe("itemFitsVehicle", () => {
  const item = {
    compatible_models: [
      cm("MERCEDES-BENZ", "Sprinter"),
      cm("FORD", "Transit"),
    ],
  };
  const v = (make: string, model: string, year?: number | null) => ({
    id: "v",
    make,
    model,
    year,
    current_odometer: 0,
  });
  it("matches make+model by planKey (case and punctuation insensitive)", () => {
    expect(itemFitsVehicle(item, v("Mercedes-Benz", "sprinter"))).toBe(true);
    expect(itemFitsVehicle(item, v("Mercedes Benz", "Sprinter"))).toBe(true);
    expect(itemFitsVehicle(item, v("FORD", "Transit"))).toBe(true);
  });
  it("rejects other models", () => {
    expect(itemFitsVehicle(item, v("FIAT", "Ducato"))).toBe(false);
    expect(itemFitsVehicle(item, v("MERCEDES-BENZ", "eSprinter"))).toBe(false);
  });
  it("planKey keeps digits: «Sprinter» does NOT fit «Sprinter 316» (keys sprinter vs sprinter316)", () => {
    expect(itemFitsVehicle(item, v("Mercedes-Benz", "Sprinter 316"))).toBe(false);
    const own = { compatible_models: [cm("Mercedes-Benz", "Sprinter 316")] };
    expect(itemFitsVehicle(own, v("Mercedes-Benz", "sprinter-316"))).toBe(true);
  });
  it("compares by stored make_key/model_key, not by the display spelling", () => {
    const keyed = { compatible_models: [{ make: "x", model: "y", make_key: "ford", model_key: "transit" }] };
    expect(itemFitsVehicle(keyed, v("Ford", "Transit"))).toBe(true);
  });
  it("empty list = универсальная позиция, подходит всем", () => {
    expect(itemFitsVehicle({ compatible_models: [] }, v("FIAT", "Ducato"))).toBe(true);
  });
  it("year range: outside → false, inside → true, vehicle without year passes by keys", () => {
    const ranged = { compatible_models: [cm("Ford", "Transit", { year_from: 2019, year_to: 2022 })] };
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2018))).toBe(false);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2023))).toBe(false);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", 2020))).toBe(true);
    expect(itemFitsVehicle(ranged, v("Ford", "Transit", null))).toBe(true);
  });
});

describe("modelKey", () => {
  it("joins planKey make and model keys", () => {
    expect(modelKey(cm("MERCEDES-BENZ", "Sprinter"))).toBe("mercedesbenz|sprinter");
    expect(modelKey(cm("Ford", "Transit"))).toBe(modelKey(cm("FORD", "TRANSIT")));
  });
});

describe("itemMatchesModelKey", () => {
  const ford = { compatible_models: [cm("Ford", "Transit")] };
  it("empty key = no filter", () => {
    expect(itemMatchesModelKey(ford, "")).toBe(true);
  });
  it("universal item shows together with matching ones", () => {
    expect(itemMatchesModelKey({ compatible_models: [] }, modelKey(cm("FIAT", "Ducato")))).toBe(true);
  });
  it("matches by keys, not by spelling", () => {
    expect(itemMatchesModelKey(ford, modelKey(cm("FORD", "transit")))).toBe(true);
    expect(itemMatchesModelKey(ford, modelKey(cm("Fiat", "Ducato")))).toBe(false);
  });
});

describe("stock mismatch", () => {
  it("negative balance is a mismatch and needs restock even without a minimum", () => {
    expect(isStockMismatch(-1)).toBe(true);
    expect(isStockMismatch(0)).toBe(false);
    expect(needsRestock(-2, 0)).toBe(true);
    expect(needsRestock(0, 0)).toBe(false);
    expect(needsRestock(3, 5)).toBe(true);
    expect(needsRestock(5, 5)).toBe(false);
  });
});

describe("buildCompatibleModels", () => {
  const opts = [cm("Ford", "Transit"), cm("Fiat", "Ducato")];
  const keyOf = (m: { make: string; model: string }) => `${m.make}|${m.model}`;
  it("keeps only selected models; empty years = no limit", () => {
    const sel = new Map([["Ford|Transit", { from: "", to: "" }]]);
    expect(buildCompatibleModels(opts, sel, keyOf)).toEqual({
      ok: true,
      models: [{ make: "Ford", model: "Transit" }],
    });
  });
  it("passes years as numbers", () => {
    const sel = new Map([["Fiat|Ducato", { from: "2019", to: "2022" }]]);
    expect(buildCompatibleModels(opts, sel, keyOf)).toEqual({
      ok: true,
      models: [{ make: "Fiat", model: "Ducato", year_from: 2019, year_to: 2022 }],
    });
  });
  it("one-sided range is fine", () => {
    const sel = new Map([["Ford|Transit", { from: "", to: "2020" }]]);
    expect(buildCompatibleModels(opts, sel, keyOf)).toEqual({
      ok: true,
      models: [{ make: "Ford", model: "Transit", year_to: 2020 }],
    });
  });
  it("rejects from > to and non-year input", () => {
    expect(buildCompatibleModels(opts, new Map([["Ford|Transit", { from: "2023", to: "2020" }]]), keyOf)).toEqual({ ok: false });
    expect(buildCompatibleModels(opts, new Map([["Ford|Transit", { from: "abc", to: "" }]]), keyOf)).toEqual({ ok: false });
    expect(buildCompatibleModels(opts, new Map([["Ford|Transit", { from: "1800", to: "" }]]), keyOf)).toEqual({ ok: false });
  });
  it("nothing selected = empty list (universal item)", () => {
    expect(buildCompatibleModels(opts, new Map(), keyOf)).toEqual({ ok: true, models: [] });
  });
});

describe("lastReceiptPrice и отменённый приход (252)", () => {
  it("приход, отменённый сторно, цену не даёт — берётся предыдущий", () => {
    expect(
      lastReceiptPrice([
        { id: "s", kind: "out", unit_price: null, repair_part_id: null, reverses_id: "typo" },
        { id: "typo", kind: "in", unit_price: 84, repair_part_id: null, reverses_id: null },
        { id: "ok", kind: "in", unit_price: 8.4, repair_part_id: null, reverses_id: null },
      ]),
    ).toBe(8.4);
  });
});

describe("olderThanAYear: опечатка в годе", () => {
  it("больше года назад — да; ровно год и свежее — нет; мусор — нет", () => {
    expect(olderThanAYear("2016-10-11", "2026-10-12")).toBe(true);
    expect(olderThanAYear("2025-10-11", "2026-10-12")).toBe(true);
    expect(olderThanAYear("2025-10-12", "2026-10-12")).toBe(false);
    expect(olderThanAYear("2026-09-01", "2026-10-12")).toBe(false);
    expect(olderThanAYear("", "2026-10-12")).toBe(false);
  });
});

describe("liveChecks — отменённые проверки UVV в расчёт не идут (255)", () => {
  const row = (id: string, checked_on: string, result: string, voids_id: string | null = null) => ({ id, checked_on, result, voids_id });

  it("убирает и строку-отмену, и отменённую проверку, порядок остальных сохраняет", () => {
    const rows = [row("v", "2026-10-12", "passed", "b"), row("c", "2026-09-01", "issues"), row("b", "2026-08-01", "passed"), row("a", "2025-08-01", "passed")];
    expect(liveChecks(rows).map((r) => r.id)).toEqual(["c", "a"]);
  });

  it("отмена ошибочной «пройдена» возвращает срок к предыдущей пройденной — предмет просрочен", () => {
    const rows = [row("v", "2026-10-12", "passed", "b"), row("b", "2026-10-01", "passed"), row("a", "2025-08-01", "passed")];
    expect(uvvState(rows.filter((r) => !r.voids_id), 12, "2026-10-12").kind).toBe("ok");
    const s = uvvState(liveChecks(rows), 12, "2026-10-12");
    expect(s).toMatchObject({ kind: "overdue", lastPassedOn: "2025-08-01", nextCheckOn: "2026-08-01" });
  });

  it("отменили единственную проверку: первая проверка, а со старым днём заведения — просрочено", () => {
    const rows = [row("v", "2026-10-12", "passed", "a"), row("a", "2026-10-01", "passed")];
    expect(liveChecks(rows)).toEqual([]);
    expect(uvvState(liveChecks(rows), 12, "2026-10-12", "2026-09-01").kind).toBe("first_due");
    expect(uvvState(liveChecks(rows), 12, "2026-10-12", "2025-01-01").kind).toBe("overdue");
  });
});

describe("equipmentSummary — плитки над оборудованием (27.10)", () => {
  const eq = (status: "active" | "retired", purchase_cost: number | null, kind: UvvState["kind"]) => ({ status, purchase_cost, uvv: { kind } });

  it("считает стоимость и проверки только по несписанным, без цены — отдельно", () => {
    const s = equipmentSummary([
      eq("active", 2100, "ok"),
      eq("active", 587, "due_soon"),
      eq("active", null, "overdue"),
      eq("active", 167.5, "none"),
      eq("retired", 9000, "overdue"),
    ]);
    expect(s).toEqual({ value: 2854.5, unpriced: 1, checksDue: 2 });
  });

  it("пустой список — нули, а не ошибка", () => {
    expect(equipmentSummary([])).toEqual({ value: 0, unpriced: 0, checksDue: 0 });
  });
});

describe("attentionTileTone", () => {
  it("красный при счётчике, зелёный только при непустом списке, иначе нейтральный", async () => {
    const { attentionTileTone } = await import("./logic");
    expect(attentionTileTone(3, true)).toBe("danger");
    expect(attentionTileTone(0, true)).toBe("success");
    expect(attentionTileTone(0, false)).toBe("muted");
  });
});
