import { describe, expect, it } from "vitest";
import {
  insertValues,
  numberKey,
  parseInventoryRow,
  placeKey,
  planInventoryRows,
  INVENTORY_ERROR_KEYS,
  INVENTORY_WARNING_KEYS,
  type CurrentItem,
  type InventoryRowContext,
} from "./inventory-rows";
import type { InventoryCandidate } from "./schema";
import { t } from "@/lib/i18n/messages";
import { ITEM_INPUT_ERROR_KEYS } from "@/lib/inventory/error-keys";

const PLACE_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_17 = "22222222-2222-4222-8222-222222222222";

function ctx(over: Partial<InventoryRowContext> = {}): InventoryRowContext {
  return {
    existingHere: new Map(),
    existingElsewhere: new Map(),
    places: new Map([[placeKey("Büro 1"), PLACE_ID]]),
    prefix: null,
    ...over,
  };
}

function current(over: Partial<CurrentItem> = {}): CurrentItem {
  return {
    id: ITEM_17,
    kind: "piece",
    name: "Monitor",
    inventory_number: "17",
    category: "it",
    manufacturer: null,
    model: null,
    serial_number: null,
    place_detail: null,
    condition: "good",
    unit: "pcs",
    quantity: 1,
    min_quantity: null,
    purchased_on: null,
    unit_cost_net: null,
    supplier: null,
    invoice_number: null,
    warranty_until: null,
    note: null,
    legacy_label: null,
    status: "active",
    placeName: "Büro 1",
    ...over,
  };
}

const monitor: InventoryCandidate = { inventory_number: "17", name: "Monitor", kind: "piece", place: "Büro 1" };

describe("parseInventoryRow — новая вещь", () => {
  it("номер свободен → create со всеми полями формы", () => {
    const r = parseInventoryRow({ ...monitor, category: "IT & Technik", manufacturer: "Dell" }, ctx());
    expect(r.action).toBe("create");
    expect(r.number).toBe("17");
    expect(r.placeId).toBe(PLACE_ID);
    expect(r.values).toMatchObject({
      kind: "piece",
      name: "Monitor",
      inventory_number: "17",
      category: "it",
      manufacturer: "Dell",
      unit: "pcs",
      quantity: 1,
      condition: "good",
    });
    expect(r.warnings).toEqual([]);
  });

  it("вид, категорию и единицу принимает кодом и подписью на любом языке", () => {
    const r = parseInventoryRow(
      { name: "Papier", kind: "По количеству", category: "office", unit: "Ries (500 Blatt)", quantity: 12, place: "Büro 1" },
      ctx(),
    );
    expect(r.action).toBe("create");
    expect(r.values).toMatchObject({ kind: "stock", category: "office", unit: "ream", quantity: 12 });
  });

  it("непонятный вид, категория или единица — ошибка строки, а не «Прочее»", () => {
    expect(parseInventoryRow({ ...monitor, kind: "Gerät" }, ctx())).toMatchObject({ action: "error", code: "kind_unknown" });
    expect(parseInventoryRow({ ...monitor, category: "Elektro" }, ctx())).toMatchObject({
      action: "error",
      code: "category_unknown",
    });
    expect(parseInventoryRow({ ...monitor, kind: "stock", quantity: 3, unit: "Eimer" }, ctx())).toMatchObject({
      action: "error",
      code: "unit_unknown",
    });
  });

  it("stock без количества → stock_quantity_required", () => {
    const r = parseInventoryRow({ name: "Papier", kind: "stock", unit: "ream", place: "Büro 1" }, ctx());
    expect(r).toMatchObject({ action: "error", code: "stock_quantity_required" });
  });

  it("пустое название и пустое место — ошибки", () => {
    expect(parseInventoryRow({ ...monitor, name: "  " }, ctx())).toMatchObject({ action: "error", code: "name_required" });
    expect(parseInventoryRow({ ...monitor, place: undefined }, ctx())).toMatchObject({
      action: "error",
      code: "place_required",
    });
  });

  it("неизвестное место создаётся по имени — с предупреждением", () => {
    const r = parseInventoryRow({ ...monitor, place: " Lager  Keller " }, ctx());
    expect(r.action).toBe("create");
    expect(r.placeId).toBeNull();
    expect(r.placeName).toBe("Lager Keller");
    expect(r.warnings).toContain("place_created");
  });

  it("без номера — программа выдаст свой, человек предупреждён о повторной загрузке", () => {
    const r = parseInventoryRow({ ...monitor, inventory_number: undefined }, ctx());
    expect(r.action).toBe("create");
    expect(r.number).toBeNull();
    expect(r.values.inventory_number).toBeNull();
    expect(r.warnings).toContain("number_generated");
  });

  it("вид не указан: по количеству или единице — stock, иначе штучная", () => {
    expect(parseInventoryRow({ name: "Papier", quantity: 10, unit: "ream", place: "Büro 1" }, ctx()).values.kind).toBe(
      "stock",
    );
    expect(parseInventoryRow({ name: "Stuhl", place: "Büro 1" }, ctx()).values.kind).toBe("piece");
  });
});

describe("parseInventoryRow — номер этой локации", () => {
  const here = () => ctx({ existingHere: new Map([[numberKey("17"), ITEM_17]]) });

  it("номер из этой локации → update, место и количество из файла → предупреждения", () => {
    const r = parseInventoryRow({ ...monitor, place: "Keller", quantity: 3, manufacturer: "Dell" }, here());
    expect(r.action).toBe("update");
    expect(r.itemId).toBe(ITEM_17);
    expect(r.warnings).toEqual(expect.arrayContaining(["place_ignored", "quantity_ignored"]));
    expect(r.values).not.toHaveProperty("place_id");
    expect(r.values).not.toHaveProperty("quantity");
    expect(r.values).toMatchObject({ name: "Monitor", manufacturer: "Dell" });
  });

  it("регистр и пробелы номера не важны", () => {
    const r = parseInventoryRow({ ...monitor, inventory_number: " inv-17 " }, ctx({ existingHere: new Map([[numberKey("INV-17"), ITEM_17]]) }));
    expect(r).toMatchObject({ action: "update", itemId: ITEM_17 });
  });

  it("пустая ячейка у update не попадает в values", () => {
    const r = parseInventoryRow({ inventory_number: "17", name: "Monitor", manufacturer: "", model: undefined }, here());
    expect(r.action).toBe("update");
    expect(Object.keys(r.values).sort()).toEqual(["name"]);
  });

  it("с текущим состоянием: пишет только изменённое и молчит, если место и количество те же", () => {
    const c = ctx({
      existingHere: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ manufacturer: "Dell" })]]),
    });
    const same = parseInventoryRow({ ...monitor, manufacturer: "Dell", quantity: 1, category: "it" }, c);
    expect(same).toMatchObject({ action: "update", warnings: [] });
    expect(same.values).toEqual({});
    const changed = parseInventoryRow({ ...monitor, model: "U2720Q" }, c);
    expect(changed.values).toEqual({ model: "U2720Q" });
  });

  it("правка не может дать штучной серийный… и вещи по количеству — серийный номер", () => {
    const c = ctx({
      existingHere: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ kind: "stock", unit: "ream", quantity: 4, name: "Papier" })]]),
    });
    expect(parseInventoryRow({ inventory_number: "17", name: "Papier", serial_number: "SN1" }, c)).toMatchObject({
      action: "error",
      code: "stock_serial",
    });
  });

  it("вид в файле другой — предупреждение, вид не меняется", () => {
    const c = ctx({
      existingHere: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current()]]),
    });
    const r = parseInventoryRow({ ...monitor, kind: "stock" }, c);
    expect(r.action).toBe("update");
    expect(r.warnings).toContain("kind_ignored");
    expect(r.values).not.toHaveProperty("kind");
  });

  it("списанная вещь этой локации — ошибка, а не тихая правка", () => {
    const c = ctx({
      existingHere: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ status: "disposed" })]]),
    });
    expect(parseInventoryRow(monitor, c)).toMatchObject({ action: "error", code: "item_disposed" });
  });

  it("номер стёрт, но record_id своей вещи → update", () => {
    const r = parseInventoryRow({ name: "Monitor", record_id: ITEM_17 }, here());
    expect(r).toMatchObject({ action: "update", itemId: ITEM_17 });
  });
});

describe("parseInventoryRow — номер другой локации", () => {
  const elsewhere = (prefix: string | null) =>
    ctx({ existingElsewhere: new Map([[numberKey("17"), "Spandau"]]), prefix });

  it("без префикса → error number_taken_other_location с названием локации", () => {
    const r = parseInventoryRow(monitor, elsewhere(null));
    expect(r).toMatchObject({ action: "error", code: "number_taken_other_location", location: "Spandau" });
  });

  it("локацию, которую человек не видит, не называет", () => {
    const r = parseInventoryRow(monitor, ctx({ existingElsewhere: new Map([[numberKey("17"), ""]]) }));
    expect(r).toMatchObject({ action: "error", code: "number_taken_other_location", location: null });
  });

  it("с префиксом «S-» → create S-17, исходный текст — в legacy_label", () => {
    const r = parseInventoryRow(monitor, elsewhere("S-"));
    expect(r.action).toBe("create");
    expect(r.number).toBe("S-17");
    expect(r.values).toMatchObject({ inventory_number: "S-17", legacy_label: "17" });
  });

  it("префиксный номер уже есть здесь (повторная загрузка) → update той вещи", () => {
    const c = ctx({
      existingElsewhere: new Map([[numberKey("17"), "Spandau"]]),
      existingHere: new Map([[numberKey("S-17"), ITEM_17]]),
      prefix: "S-",
    });
    expect(parseInventoryRow(monitor, c)).toMatchObject({ action: "update", itemId: ITEM_17 });
  });

  it("префиксный номер тоже занят в другой локации → ошибка", () => {
    const c = ctx({
      existingElsewhere: new Map([
        [numberKey("17"), "Spandau"],
        [numberKey("S-17"), "Spandau"],
      ]),
      prefix: "S-",
    });
    expect(parseInventoryRow(monitor, c)).toMatchObject({ action: "error", code: "number_taken_other_location" });
  });
});

describe("planInventoryRows", () => {
  it("повтор номера в файле → error у второй строки", () => {
    const [first, second] = planInventoryRows([monitor, { ...monitor, inventory_number: "17 " }], ctx());
    expect(first.action).toBe("create");
    expect(second).toMatchObject({ action: "error", code: "number_duplicate_in_file" });
  });

  it("один и тот же файл дважды: сначала создание, потом обновление — без ошибок и без предупреждений", () => {
    const file: InventoryCandidate[] = [
      { inventory_number: "17", name: "Monitor", kind: "Einzelstück", category: "IT & Technik", place: "Büro 1", quantity: 1, unit: "Stück", manufacturer: "Dell" },
      { inventory_number: "P-1", name: "Papier A4", kind: "Verbrauchsmaterial", category: "office", place: "Lager Keller", quantity: 40, unit: "ream", min_quantity: 10 },
      { inventory_number: "S-17", name: "Stuhl", place: "Büro 1" },
    ];
    const first = planInventoryRows(file, ctx());
    expect(first.map((r) => r.action)).toEqual(["create", "create", "create"]);
    expect(first.every((r) => !r.code)).toBe(true);

    // Что база получит после первой загрузки: места и вещи с выданными id.
    const places = new Map(ctx().places);
    const existingHere = new Map<string, string>();
    const currentMap = new Map<string, CurrentItem>();
    first.forEach((r, i) => {
      const placeName = r.placeName!;
      if (!places.has(placeKey(placeName))) places.set(placeKey(placeName), `place-${i}`);
      const id = `item-${i}`;
      existingHere.set(numberKey(r.number!), id);
      currentMap.set(id, { ...(r.values as CurrentItem), id, status: "active", placeName });
    });

    const second = planInventoryRows(file, { ...ctx(), places, existingHere, current: currentMap });
    expect(second.map((r) => r.action)).toEqual(["update", "update", "update"]);
    expect(second.map((r) => r.itemId)).toEqual(["item-0", "item-1", "item-2"]);
    expect(second.flatMap((r) => r.warnings)).toEqual([]);
    // Ничего не поменялось — нечего и писать (журнал не обрастает пустыми «edited»).
    expect(second.map((r) => r.values)).toEqual([{}, {}, {}]);
  });
});

describe("insertValues", () => {
  it("у каждой строки одинаковый набор колонок — пачка однородна (грабли NULL в PostgREST)", () => {
    const rows = planInventoryRows(
      [
        monitor,
        { name: "Papier", kind: "stock", unit: "ream", quantity: 5, place: "Büro 1", supplier: "Otto" },
        { name: "Stuhl", place: "Büro 1" },
      ],
      ctx(),
    );
    const keys = rows.map((r) => Object.keys(insertValues("org", PLACE_ID, r.values)).sort().join(","));
    expect(new Set(keys).size).toBe(1);
    const row = insertValues("org", PLACE_ID, rows[2].values);
    expect(row).toMatchObject({ organization_id: "org", place_id: PLACE_ID, inventory_number: null, condition: "good" });
  });
});

describe("тексты кодов", () => {
  it("у каждого кода ошибки и предупреждения есть перевод", () => {
    for (const key of [...Object.values(INVENTORY_ERROR_KEYS), ...Object.values(INVENTORY_WARNING_KEYS), ...Object.values(ITEM_INPUT_ERROR_KEYS)]) {
      expect(t("de", key), key).not.toBe(key);
    }
  });
});
