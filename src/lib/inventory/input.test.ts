import { describe, expect, it } from "vitest";
import type { InventoryItem } from "@/types/inventory";
import type { ItemInput } from "./logic";
import {
  cleanDay,
  cleanOccurredOn,
  cleanPlaceName,
  isIsoDay,
  isStorableNumber,
  itemInputFromRow,
  prepareItemInput,
  prepareItemPatch,
} from "./input";

const base: ItemInput = {
  kind: "piece",
  name: "Monitor Dell 27",
  inventory_number: null,
  category: "it",
  manufacturer: null,
  model: null,
  serial_number: null,
  place_detail: null,
  condition: "good",
  unit: "pcs",
  quantity: null,
  min_quantity: null,
  purchased_on: null,
  unit_cost_net: null,
  supplier: null,
  invoice_number: null,
  warranty_until: null,
  note: null,
  legacy_label: null,
};

const paper: ItemInput = { ...base, kind: "stock", name: "Papier A4", category: "consumables", unit: "ream", quantity: 12, min_quantity: 5 };

describe("числа из формы", () => {
  it("NaN, Infinity и слишком большое — не число для базы", () => {
    expect(isStorableNumber(NaN)).toBe(false);
    expect(isStorableNumber(Infinity)).toBe(false);
    expect(isStorableNumber(-Infinity)).toBe(false);
    expect(isStorableNumber(1e10)).toBe(false);
    expect(isStorableNumber(9_999_999_999.99)).toBe(true);
    expect(isStorableNumber(0)).toBe(true);
  });

  it("NaN в количестве, минимуме или цене — quantity_invalid с полем", () => {
    expect(prepareItemInput({ ...paper, quantity: NaN })).toEqual({ ok: false, code: "quantity_invalid", field: "quantity" });
    expect(prepareItemInput({ ...paper, min_quantity: Infinity })).toEqual({
      ok: false,
      code: "quantity_invalid",
      field: "min_quantity",
    });
    expect(prepareItemInput({ ...base, unit_cost_net: NaN })).toEqual({
      ok: false,
      code: "quantity_invalid",
      field: "unit_cost_net",
    });
  });

  it("число строкой (подделанная форма) — тоже не число", () => {
    expect(prepareItemInput({ ...paper, quantity: "12" as unknown as number }).ok).toBe(false);
  });
});

describe("даты из формы", () => {
  it("пустая строка — это «нет даты», а не ошибка базы", () => {
    const r = prepareItemInput({ ...base, purchased_on: "", warranty_until: "  " });
    expect(r.ok && r.value.purchased_on).toBe(null);
    expect(r.ok && r.value.warranty_until).toBe(null);
  });

  it("настоящий день проходит, несуществующий — date_invalid", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("28.02.2026")).toBe(false);
    expect(prepareItemInput({ ...base, purchased_on: "2026-13-01" })).toEqual({
      ok: false,
      code: "date_invalid",
      field: "purchased_on",
    });
    const ok = prepareItemInput({ ...base, warranty_until: "2028-10-06" });
    expect(ok.ok && ok.value.warranty_until).toBe("2028-10-06");
  });

  it("дата события: пусто → null (сегодня ставит база), мусор — отказ", () => {
    expect(cleanOccurredOn("")).toEqual({ ok: true, value: null });
    expect(cleanOccurredOn(undefined)).toEqual({ ok: true, value: null });
    expect(cleanOccurredOn("2026-10-01")).toEqual({ ok: true, value: "2026-10-01" });
    expect(cleanOccurredOn("gestern").ok).toBe(false);
    expect(cleanDay(5)).toBe(undefined);
  });
});

describe("значения списков", () => {
  it("вид, категория, состояние или единица не из списка — value_unsupported, а не 23514", () => {
    expect(prepareItemInput({ ...base, category: "cars" as never })).toEqual({
      ok: false,
      code: "value_unsupported",
      field: "category",
    });
    expect(prepareItemInput({ ...base, kind: "box" as never }).ok).toBe(false);
    expect(prepareItemInput({ ...base, condition: "new" as never }).ok).toBe(false);
    expect(prepareItemInput({ ...paper, unit: "m" as never }).ok).toBe(false);
  });

  it("пропущенные необязательные поля (undefined с клиента) становятся null", () => {
    const r = prepareItemInput({ ...base, manufacturer: undefined as never, purchased_on: undefined as never });
    expect(r.ok && r.value.manufacturer).toBe(null);
    expect(r.ok && r.value.purchased_on).toBe(null);
  });

  it("смысловые проверки logic.ts по-прежнему работают", () => {
    expect(prepareItemInput({ ...base, name: "  " })).toEqual({ ok: false, code: "name_required", field: "name" });
    expect(prepareItemInput({ ...paper, quantity: null }).ok).toBe(false);
  });
});

const row = {
  ...paper,
  id: "i1",
  quantity: 12,
  min_quantity: 5,
  inventory_number: "INV-00001",
} as unknown as InventoryItem;

describe("правка по частям", () => {
  const current = itemInputFromRow(row);

  it("в базу уходят только присланные описательные поля, уже очищенные", () => {
    const r = prepareItemPatch(current, { name: "  Papier A4 80g ", supplier: "" });
    expect(r).toEqual({ ok: true, changes: { name: "Papier A4 80g", supplier: null } });
  });

  it("вид не меняется", () => {
    expect(prepareItemPatch(current, { kind: "piece" })).toEqual({ ok: false, code: "kind_immutable", field: "kind" });
    expect(prepareItemPatch(current, { kind: "stock", name: "X" }).ok).toBe(true);
  });

  it("количество меняется только приходом/расходом", () => {
    expect(prepareItemPatch(current, { quantity: 20 })).toEqual({
      ok: false,
      code: "quantity_via_booking",
      field: "quantity",
    });
    // То же число или null (поле не трогали) — не правка количества.
    expect(prepareItemPatch(current, { quantity: 12, note: "x" }).ok).toBe(true);
    expect(prepareItemPatch(current, { quantity: null, note: "x" }).ok).toBe(true);
  });

  it("у штучной количество другое — piece_quantity", () => {
    const piece = itemInputFromRow({ ...row, kind: "piece", unit: "pcs", quantity: 1, min_quantity: null } as InventoryItem);
    expect(prepareItemPatch(piece, { quantity: 3 })).toEqual({ ok: false, code: "piece_quantity", field: "quantity" });
  });

  it("патч проверяется вместе с текущим состоянием: серийный у вещи по количеству — отказ", () => {
    expect(prepareItemPatch(current, { serial_number: "SN1" })).toEqual({
      ok: false,
      code: "stock_serial",
      field: "serial_number",
    });
  });

  it("номер стереть нельзя — он на наклейке", () => {
    expect(prepareItemPatch(current, { inventory_number: "  " })).toEqual({
      ok: false,
      code: "number_required",
      field: "inventory_number",
    });
    const r = prepareItemPatch(current, { inventory_number: " S-17 " });
    expect(r).toEqual({ ok: true, changes: { inventory_number: "S-17" } });
  });

  it("NaN в цене при правке — quantity_invalid", () => {
    expect(prepareItemPatch(current, { unit_cost_net: NaN })).toEqual({
      ok: false,
      code: "quantity_invalid",
      field: "unit_cost_net",
    });
  });

  it("пустая дата при правке — null", () => {
    expect(prepareItemPatch(current, { purchased_on: "" })).toEqual({ ok: true, changes: { purchased_on: null } });
  });
});

describe("название места", () => {
  it("1–80 знаков после обрезки, пробелы схлопываются", () => {
    expect(cleanPlaceName("  Büro   1 ")).toBe("Büro 1");
    expect(cleanPlaceName("  ")).toBe(null);
    expect(cleanPlaceName("x".repeat(81))).toBe(null);
    expect(cleanPlaceName(5)).toBe(null);
  });
});
