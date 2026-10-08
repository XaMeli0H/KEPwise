import { describe, expect, it } from "vitest";
import {
  insertValues,
  numberKey,
  parseInventoryRow,
  placeKey,
  planInventoryRows,
  resolveImportPlace,
  inventoryErrorKey,
  INVENTORY_ERROR_KEYS,
  INVENTORY_WARNING_KEYS,
  type CurrentItem,
  type InventoryRowContext,
} from "./inventory-rows";
import type { InventoryCandidate } from "./schema";
import { t } from "@/lib/i18n/messages";
import { ITEM_INPUT_ERROR_KEYS } from "@/lib/inventory/error-keys";
import { buildPlaceTree, type LocationInfo, type PlaceRow } from "@/lib/inventory/place-tree";

const PLACE_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_17 = "22222222-2222-4222-8222-222222222222";

// ── Деревья мест ──
// Одна локация (головная «BRO Logistik»): место-локация, комната «Büro 1», общее «Garage».
const HEAD = "org-head";
const HEAD_PLACE = "place-head";
const place = (o: Partial<PlaceRow> & Pick<PlaceRow, "id" | "kind">): PlaceRow => ({
  name: null,
  note: null,
  archived_at: null,
  location_org_id: null,
  parent_place_id: null,
  ...o,
});
const SINGLE_LOCATIONS: LocationInfo[] = [{ orgId: HEAD, label: "BRO Logistik" }];
const SINGLE_PLACES: PlaceRow[] = [
  place({ id: HEAD_PLACE, kind: "location", location_org_id: HEAD }),
  place({ id: PLACE_ID, kind: "room", name: "Büro 1", location_org_id: HEAD, parent_place_id: HEAD_PLACE }),
  place({ id: "place-garage", kind: "shared", name: "Garage" }),
];
const singleTree = () => buildPlaceTree(SINGLE_PLACES, SINGLE_LOCATIONS);

// Две локации: «Zentrale» (голова) и «Potsdam». «Lager» есть в обеих, «Büro P» — только в Potsdam.
const POTSDAM = "org-potsdam";
const P_PLACE = "place-potsdam";
const MULTI_LOCATIONS: LocationInfo[] = [
  { orgId: HEAD, label: "Zentrale" },
  { orgId: POTSDAM, label: "Potsdam" },
];
const MULTI_PLACES: PlaceRow[] = [
  place({ id: HEAD_PLACE, kind: "location", location_org_id: HEAD }),
  place({ id: P_PLACE, kind: "location", location_org_id: POTSDAM }),
  place({ id: "room-h-lager", kind: "room", name: "Lager", location_org_id: HEAD, parent_place_id: HEAD_PLACE }),
  place({ id: "room-p-lager", kind: "room", name: "Lager", location_org_id: POTSDAM, parent_place_id: P_PLACE }),
  place({ id: "room-p-buero", kind: "room", name: "Büro P", location_org_id: POTSDAM, parent_place_id: P_PLACE }),
  place({ id: "place-garage", kind: "shared", name: "Garage" }),
];
const multiTree = () => buildPlaceTree(MULTI_PLACES, MULTI_LOCATIONS);

function ctx(over: Partial<InventoryRowContext> = {}): InventoryRowContext {
  return {
    existing: new Map(),
    hidden: new Set(),
    tree: singleTree(),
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
    placeId: PLACE_ID,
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

  it("single location unknown word creates head room", () => {
    const r = parseInventoryRow({ ...monitor, place: " Lager  Keller " }, ctx());
    expect(r.action).toBe("create");
    expect(r.placeId).toBeNull();
    expect(r.createRoom).toEqual({ locationOrgId: HEAD, parentPlaceId: HEAD_PLACE, name: "Lager Keller" });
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

describe("parseInventoryRow — номер видимой вещи фирмы", () => {
  const here = () => ctx({ existing: new Map([[numberKey("17"), ITEM_17]]) });

  it("номер видимой вещи → update, место и количество из файла → предупреждения", () => {
    const r = parseInventoryRow({ ...monitor, place: "Keller", quantity: 3, manufacturer: "Dell" }, here());
    expect(r.action).toBe("update");
    expect(r.itemId).toBe(ITEM_17);
    expect(r.warnings).toEqual(expect.arrayContaining(["place_ignored", "quantity_ignored"]));
    expect(r.values).not.toHaveProperty("place_id");
    expect(r.values).not.toHaveProperty("quantity");
    expect(r.values).toMatchObject({ name: "Monitor", manufacturer: "Dell" });
  });

  it("регистр и пробелы номера не важны", () => {
    const r = parseInventoryRow({ ...monitor, inventory_number: " inv-17 " }, ctx({ existing: new Map([[numberKey("INV-17"), ITEM_17]]) }));
    expect(r).toMatchObject({ action: "update", itemId: ITEM_17 });
  });

  it("пустая ячейка у update не попадает в values", () => {
    const r = parseInventoryRow({ inventory_number: "17", name: "Monitor", manufacturer: "", model: undefined }, here());
    expect(r.action).toBe("update");
    expect(Object.keys(r.values).sort()).toEqual(["name"]);
  });

  it("с текущим состоянием: пишет только изменённое и молчит, если место и количество те же", () => {
    const c = ctx({
      existing: new Map([[numberKey("17"), ITEM_17]]),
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
      existing: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ kind: "stock", unit: "ream", quantity: 4, name: "Papier" })]]),
    });
    expect(parseInventoryRow({ inventory_number: "17", name: "Papier", serial_number: "SN1" }, c)).toMatchObject({
      action: "error",
      code: "stock_serial",
    });
  });

  it("вид в файле другой — предупреждение, вид не меняется", () => {
    const c = ctx({
      existing: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current()]]),
    });
    const r = parseInventoryRow({ ...monitor, kind: "stock" }, c);
    expect(r.action).toBe("update");
    expect(r.warnings).toContain("kind_ignored");
    expect(r.values).not.toHaveProperty("kind");
  });

  it("списанная вещь этой локации — ошибка, а не тихая правка", () => {
    const c = ctx({
      existing: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ status: "disposed" })]]),
    });
    expect(parseInventoryRow(monitor, c)).toMatchObject({ action: "error", code: "item_disposed" });
  });

  it("номер стёрт, но record_id своей вещи → update", () => {
    const r = parseInventoryRow({ name: "Monitor", record_id: ITEM_17 }, here());
    expect(r).toMatchObject({ action: "update", itemId: ITEM_17 });
  });
});

describe("parseInventoryRow — номер вещи в месте, которого человек не видит", () => {
  it("hidden number is a row error", () => {
    const r = parseInventoryRow(monitor, ctx({ hidden: new Set([numberKey("17")]) }));
    expect(r).toMatchObject({ action: "error", code: "number_taken_company", field: "inventory_number", number: "17" });
    // Не обновление: RLS дал бы ноль строк без ошибки.
    expect(r.itemId).toBeUndefined();
    expect(inventoryErrorKey(r.code!)).toBe("invImpErrNumberTakenCompany");
  });

  it("регистр и пробелы не спасают: « inv-17 » тоже занят", () => {
    const r = parseInventoryRow({ ...monitor, inventory_number: " inv-17 " }, ctx({ hidden: new Set([numberKey("INV-17")]) }));
    expect(r).toMatchObject({ action: "error", code: "number_taken_company" });
  });

  it("префикса больше нет: никакой номер не переписывается", () => {
    const r = parseInventoryRow(monitor, ctx());
    expect(r).toMatchObject({ action: "create", number: "17" });
    expect(r.values.legacy_label).toBeNull();
  });
});

describe("parseInventoryRow — место из файла", () => {
  const multi = (over: Partial<InventoryRowContext> = {}) => ctx({ tree: multiTree(), ...over });

  it("one word matching a room in exactly one location", () => {
    const r = parseInventoryRow({ ...monitor, place: "büro p" }, multi());
    expect(r).toMatchObject({ action: "create", placeId: "room-p-buero", warnings: [] });
    expect(r.createRoom).toBeUndefined();
  });

  it("ambiguous word is a row error", () => {
    const r = parseInventoryRow({ ...monitor, place: "Lager" }, multi());
    expect(r).toMatchObject({ action: "error", code: "place_ambiguous", field: "place" });
    expect(inventoryErrorKey(r.code!)).toBe("invImpErrPlaceAmbiguous");
  });

  it("«Локация · Комната» выбирает комнату своей локации", () => {
    expect(parseInventoryRow({ ...monitor, place: "Potsdam · Lager" }, multi()).placeId).toBe("room-p-lager");
    expect(parseInventoryRow({ ...monitor, place: "zentrale·lager" }, multi()).placeId).toBe("room-h-lager");
  });

  it("незнакомая комната в известной локации создаётся там", () => {
    const r = parseInventoryRow({ ...monitor, place: "Potsdam · Keller" }, multi());
    expect(r).toMatchObject({ action: "create", placeId: null });
    expect(r.createRoom).toEqual({ locationOrgId: POTSDAM, parentPlaceId: P_PLACE, name: "Keller" });
    expect(r.warnings).toContain("place_created");
  });

  it("незнакомая локация — ошибка строки, а не новое место", () => {
    const r = parseInventoryRow({ ...monitor, place: "Spandau · Lager" }, multi());
    expect(r).toMatchObject({ action: "error", code: "location_unknown" });
    expect(inventoryErrorKey(r.code!)).toBe("invImpErrLocationUnknown");
  });

  it("незнакомое одно слово у фирмы с несколькими локациями — «укажи локацию», не общее место", () => {
    const r = parseInventoryRow({ ...monitor, place: "Keller" }, multi());
    expect(r).toMatchObject({ action: "error", code: "place_needs_location" });
    expect(inventoryErrorKey(r.code!)).toBe("invImpErrPlaceNeedsLocation");
  });

  it("название локации — само место-локация; общее место — по имени", () => {
    expect(parseInventoryRow({ ...monitor, place: "Potsdam" }, multi()).placeId).toBe(P_PLACE);
    expect(parseInventoryRow({ ...monitor, place: "Garage" }, multi()).placeId).toBe("place-garage");
  });

  it("одна локация: комната по имени, подпись фирмы — место-локация, без префикса", () => {
    expect(parseInventoryRow({ ...monitor, place: "Büro 1" }, ctx()).placeId).toBe(PLACE_ID);
    expect(parseInventoryRow({ ...monitor, place: "BRO Logistik" }, ctx()).placeId).toBe(HEAD_PLACE);
    expect(parseInventoryRow({ ...monitor, place: "BRO Logistik · Büro 1" }, ctx()).placeId).toBe(PLACE_ID);
  });

  it("у существующей вещи то же место другим написанием — без предупреждения", () => {
    const c = multi({
      existing: new Map([[numberKey("17"), ITEM_17]]),
      current: new Map([[ITEM_17, current({ placeId: "room-p-buero", placeName: "Potsdam · Büro P" })]]),
    });
    expect(parseInventoryRow({ ...monitor, place: "Büro P" }, c).warnings).toEqual([]);
    expect(parseInventoryRow({ ...monitor, place: "Potsdam · Büro P" }, c).warnings).toEqual([]);
    expect(parseInventoryRow({ ...monitor, place: "Garage" }, c).warnings).toEqual(["place_ignored"]);
    // Неоднозначное место у существующей вещи — не ошибка: место импорт всё равно не меняет.
    expect(parseInventoryRow({ ...monitor, place: "Lager" }, c)).toMatchObject({ action: "update", warnings: ["place_ignored"] });
  });
});

describe("resolveImportPlace", () => {
  it("архивных мест в дереве нет — имя архивной комнаты заводит новую", () => {
    const tree = buildPlaceTree(
      MULTI_PLACES.filter((p) => p.id !== "room-p-buero"),
      MULTI_LOCATIONS,
    );
    expect(resolveImportPlace("Potsdam · Büro P", tree)).toEqual({
      createRoom: { locationOrgId: POTSDAM, parentPlaceId: P_PLACE, name: "Büro P" },
    });
  });

  it("одна локация, но место-локация не видна — некуда класть комнату", () => {
    const tree = buildPlaceTree(SINGLE_PLACES.filter((p) => p.kind === "shared"), SINGLE_LOCATIONS);
    expect(resolveImportPlace("Keller", tree)).toEqual({ error: "location_unknown" });
  });

  it("слишком длинное имя новой комнаты — ошибка имени", () => {
    expect(resolveImportPlace(`Potsdam · ${"x".repeat(81)}`, multiTree())).toEqual({ error: "place_name_invalid" });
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

    // Что база получит после первой загрузки: комнаты и вещи с выданными id.
    const places = [...SINGLE_PLACES];
    const existing = new Map<string, string>();
    const currentMap = new Map<string, CurrentItem>();
    first.forEach((r, i) => {
      let placeId = r.placeId;
      if (!placeId) {
        const room = r.createRoom!;
        const found = places.find((p) => p.parent_place_id === room.parentPlaceId && placeKey(p.name ?? "") === placeKey(room.name));
        placeId = found?.id ?? `place-${i}`;
        if (!found) {
          places.push(place({ id: placeId, kind: "room", name: room.name, location_org_id: room.locationOrgId, parent_place_id: room.parentPlaceId }));
        }
      }
      const id = `item-${i}`;
      existing.set(numberKey(r.number!), id);
      const name = places.find((p) => p.id === placeId)!.name!;
      currentMap.set(id, { ...(r.values as CurrentItem), id, status: "active", placeId, placeName: name });
    });

    const tree = buildPlaceTree(places, SINGLE_LOCATIONS);
    const second = planInventoryRows(file, { ...ctx(), tree, existing, current: currentMap });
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
