import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  DISPOSAL_REASONS,
  UNITS,
  belowMinimum,
  bookingCheck,
  canDeleteItem,
  defaultOccurredOn,
  normalizeNumber,
  prefixNumber,
  validateItemInput,
  valueClassHint,
  type ItemInput,
} from "./logic";
import { DISPOSAL_REASONS as DB_REASONS, ITEM_CATEGORIES, ITEM_UNITS } from "@/types/inventory";

function piece(over: Partial<ItemInput> = {}): ItemInput {
  return {
    kind: "piece", name: "Monitor", inventory_number: null, category: "it",
    manufacturer: null, model: null, serial_number: null, place_detail: null,
    condition: "good", unit: "pcs", quantity: 1, min_quantity: null,
    purchased_on: null, unit_cost_net: null, supplier: null, invoice_number: null,
    warranty_until: null, note: null, legacy_label: null,
    ...over,
  };
}
function stock(over: Partial<ItemInput> = {}): ItemInput {
  return piece({ kind: "stock", name: "Papier", category: "office", unit: "ream", quantity: 5, ...over });
}
function code(input: ItemInput) {
  const r = validateItemInput(input);
  return r.ok ? null : `${r.code}:${r.field}`;
}

describe("validateItemInput", () => {
  it("принимает правильные штучную и по количеству", () => {
    expect(validateItemInput(piece()).ok).toBe(true);
    expect(validateItemInput(stock()).ok).toBe(true);
  });
  it("пустое название", () => {
    expect(code(piece({ name: "   " }))).toBe("name_required:name");
  });
  it("слишком длинное название", () => {
    expect(code(piece({ name: "x".repeat(121) }))).toBe("name_too_long:name");
  });
  it("слишком длинный номер", () => {
    expect(code(piece({ inventory_number: "A".repeat(41) }))).toBe("number_too_long:inventory_number");
    expect(validateItemInput(piece({ inventory_number: "A".repeat(40) })).ok).toBe(true);
  });
  it("штучная: количество не 1", () => {
    expect(code(piece({ quantity: 2 }))).toBe("piece_quantity:quantity");
  });
  it("штучная: без минимума и только штуки", () => {
    expect(code(piece({ min_quantity: 1 }))).toBe("piece_quantity:min_quantity");
    expect(code(piece({ unit: "box" }))).toBe("piece_quantity:unit");
  });
  it("штучная без количества получает 1", () => {
    const r = validateItemInput(piece({ quantity: null }));
    expect(r.ok && r.value.quantity).toBe(1);
  });
  it("по количеству: серийный номер запрещён", () => {
    expect(code(stock({ serial_number: "X" }))).toBe("stock_serial:serial_number");
  });
  it("по количеству: количество обязательно", () => {
    expect(code(stock({ quantity: null }))).toBe("stock_quantity_required:quantity");
  });
  it("отрицательные числа", () => {
    expect(code(stock({ quantity: -1 }))).toBe("quantity_negative:quantity");
    expect(code(stock({ min_quantity: -1 }))).toBe("quantity_negative:min_quantity");
    expect(code(piece({ unit_cost_net: -5 }))).toBe("cost_negative:unit_cost_net");
  });
  it("слишком длинные необязательные поля", () => {
    expect(code(piece({ place_detail: "x".repeat(81) }))).toBe("field_too_long:place_detail");
    expect(code(piece({ note: "x".repeat(1001) }))).toBe("field_too_long:note");
    expect(code(piece({ supplier: "x".repeat(121) }))).toBe("field_too_long:supplier");
  });
  it("нормализует: пробелы, пустые строки в null", () => {
    const r = validateItemInput(piece({ name: "  Monitor  ", inventory_number: "  S-  17 ", model: "  ", note: " a " }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.name).toBe("Monitor");
      expect(r.value.inventory_number).toBe("S- 17");
      expect(r.value.model).toBeNull();
      expect(r.value.note).toBe("a");
    }
  });
  it("пустой номер остаётся null (выдаст программа)", () => {
    const r = validateItemInput(piece({ inventory_number: "  " }));
    expect(r.ok && r.value.inventory_number).toBeNull();
  });
});

describe("номера", () => {
  it("normalizeNumber", () => {
    expect(normalizeNumber("  ab   Cd  1 ")).toBe("ab Cd 1");
  });
  it("prefixNumber", () => {
    expect(prefixNumber("S-", "17")).toBe("S-17");
    expect(prefixNumber("S-", "S-17")).toBe("S-17");
    expect(prefixNumber("", "17")).toBe("17");
  });
});

describe("valueClassHint", () => {
  it("границы GWG", () => {
    expect(valueClassHint({ kind: "piece", unit_cost_net: 250 })).toBe("le250");
    expect(valueClassHint({ kind: "piece", unit_cost_net: 250.01 })).toBe("gwg");
    expect(valueClassHint({ kind: "piece", unit_cost_net: 800 })).toBe("gwg");
    expect(valueClassHint({ kind: "piece", unit_cost_net: 800.01 })).toBe("over800");
  });
  it("нет подсказки у stock и без цены", () => {
    expect(valueClassHint({ kind: "stock", unit_cost_net: 5 })).toBeNull();
    expect(valueClassHint({ kind: "piece", unit_cost_net: null })).toBeNull();
  });
});

describe("bookingCheck — как inventory_book_quantity", () => {
  it("расход больше остатка — invErrQuantityNegative, остаток после показан", () => {
    expect(bookingCheck("out", 40, 999)).toEqual({ after: -959, error: "invErrQuantityNegative" });
    expect(bookingCheck("out", 40, 40)).toEqual({ after: 0, error: null });
  });
  it("приход и поправка; ноль, минус и NaN — неверное число (поправка до 0 — можно)", () => {
    expect(bookingCheck("in", 40, 5)).toEqual({ after: 45, error: null });
    expect(bookingCheck("correct", 40, 0)).toEqual({ after: 0, error: null });
    expect(bookingCheck("in", 40, 0).error).toBe("invErrQuantityInvalid");
    expect(bookingCheck("out", 40, -1).error).toBe("invErrQuantityInvalid");
    expect(bookingCheck("correct", 40, Number.NaN).error).toBe("invErrQuantityInvalid");
  });
});

describe("belowMinimum", () => {
  const base = { kind: "stock" as const, quantity: 2, min_quantity: 5, status: "active" as const };
  it("меньше минимума", () => expect(belowMinimum(base)).toBe(true));
  it("равно минимуму — не меньше", () => expect(belowMinimum({ ...base, quantity: 5 })).toBe(false));
  it("без минимума", () => expect(belowMinimum({ ...base, min_quantity: null })).toBe(false));
  it("списанная", () => expect(belowMinimum({ ...base, status: "disposed" })).toBe(false));
  it("штучная", () => expect(belowMinimum({ ...base, kind: "piece" })).toBe(false));
});

describe("defaultOccurredOn", () => {
  it("по поясу компании, не по UTC", () => {
    expect(defaultOccurredOn("Europe/Berlin", new Date("2026-10-05T22:30:00Z"))).toBe("2026-10-06");
  });
});

describe("canDeleteItem", () => {
  it("только создание и правки", () => {
    expect(canDeleteItem([{ kind: "created" }, { kind: "edited" }], 0)).toBe(true);
    expect(canDeleteItem([], 0)).toBe(true);
  });
  it("есть движение", () => {
    expect(canDeleteItem([{ kind: "created" }, { kind: "moved" }], 0)).toBe(false);
  });
  it("есть живая строка пересчёта", () => {
    expect(canDeleteItem([{ kind: "created" }], 1)).toBe(false);
  });
});

describe("списки значений", () => {
  it("совпадают со значениями базы", () => {
    expect([...UNITS].sort()).toEqual([...ITEM_UNITS].sort());
    expect([...CATEGORIES].sort()).toEqual([...ITEM_CATEGORIES].sort());
    expect([...DISPOSAL_REASONS].sort()).toEqual([...DB_REASONS].sort());
  });
});
