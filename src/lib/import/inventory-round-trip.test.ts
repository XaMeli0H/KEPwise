import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { inventoryExportRow, type ExportedInventoryItem } from "./export-rows";
import { buildTemplateWorkbook } from "./template-file";
import { parseTemplateWorkbook } from "./template-parse";
import { numberKey, placeKey, planInventoryRows, type CurrentItem } from "./inventory-rows";
import { templateSheet } from "./template-schema";

/**
 * Круг «выгрузка → Excel → загрузка» для листа «Inventar» (правило проекта
 * import-fields-in-sync): каждое поле, которое лист пишет, обязано вернуться
 * тем же значением, а возврат неизменённого файла — дать «обновить» без единой
 * правки и без предупреждений. Файл собирает настоящий генератор, читает
 * настоящий разбор.
 */

const PLACE = "33333333-3333-4333-8333-333333333333";

const monitor: ExportedInventoryItem = {
  id: "11111111-1111-4111-8111-111111111111",
  inventory_number: "INV-00017",
  name: "Monitor 27\"",
  kind: "piece",
  category: "it",
  placeName: "Büro 1",
  place_detail: "Fenster",
  quantity: 1,
  unit: "pcs",
  min_quantity: null,
  serial_number: "SN-4711",
  manufacturer: "Dell",
  model: "U2720Q",
  purchased_on: "2025-03-14",
  unit_cost_net: 389.9,
  supplier: "Otto Office",
  invoice_number: "RE-2025-118",
  warranty_until: "2028-03-14",
  note: "mit Halterung",
};

const paper: ExportedInventoryItem = {
  ...monitor,
  id: "22222222-2222-4222-8222-222222222222",
  inventory_number: "P-1",
  name: "Papier A4",
  kind: "stock",
  category: "consumables",
  placeName: "Lager Keller",
  place_detail: null,
  quantity: 40,
  unit: "ream",
  min_quantity: 10,
  serial_number: null,
  manufacturer: null,
  model: null,
  unit_cost_net: 4.25,
  warranty_until: null,
  note: null,
};

async function roundTrip(locale: "de" | "ru", items: ExportedInventoryItem[]) {
  const buf = await buildTemplateWorkbook(locale, {}, ["inventory"], { inventory: items.map(inventoryExportRow) });
  return parseTemplateWorkbook(Buffer.from(buf));
}

function current(i: ExportedInventoryItem, placeName: string): CurrentItem {
  return {
    id: i.id,
    kind: i.kind,
    name: i.name,
    inventory_number: i.inventory_number,
    category: i.category,
    manufacturer: i.manufacturer,
    model: i.model,
    serial_number: i.serial_number,
    place_detail: i.place_detail,
    condition: "good",
    unit: i.unit,
    quantity: i.quantity,
    min_quantity: i.min_quantity,
    purchased_on: i.purchased_on,
    unit_cost_net: i.unit_cost_net,
    supplier: i.supplier,
    invoice_number: i.invoice_number,
    warranty_until: i.warranty_until,
    note: i.note,
    legacy_label: null,
    status: "active",
    placeName,
  };
}

describe("лист «Inventar»: выгрузка → Excel → загрузка", () => {
  it("лист узнаётся, вид и категория пишутся подписью на языке скачавшего", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["inventory"], { inventory: [inventoryExportRow(paper)] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.getWorksheet(t("de", "inventory"))!;
    const cols = templateSheet("inventory")!.columns.map((c) => c.key);
    const cell = (key: string) => ws.getRow(3).getCell(cols.indexOf(key) + 1).value;
    expect(cell("kind")).toBe(t("de", "invTplKindStock"));
    expect(cell("unit")).toBe(t("de", "invTplUnitReam"));
    expect(cell("place")).toBe("Lager Keller");
  });

  it.each(["de", "ru"] as const)("каждое поле возвращается тем же значением (%s)", async (locale) => {
    const parsed = await roundTrip(locale, [monitor, paper]);
    expect(parsed?.issues).toEqual([]);
    const [m, p] = parsed!.result.inventory;
    expect(m).toMatchObject({
      record_id: monitor.id,
      inventory_number: "INV-00017",
      name: "Monitor 27\"",
      kind: "piece",
      category: "it",
      place: "Büro 1",
      place_detail: "Fenster",
      quantity: 1,
      unit: "pcs",
      serial_number: "SN-4711",
      manufacturer: "Dell",
      model: "U2720Q",
      purchased_on: "2025-03-14",
      unit_cost_net: 389.9,
      supplier: "Otto Office",
      invoice_number: "RE-2025-118",
      warranty_until: "2028-03-14",
      note: "mit Halterung",
    });
    expect(p).toMatchObject({ kind: "stock", category: "consumables", unit: "ream", quantity: 40, min_quantity: 10 });
  });

  it("возврат неизменённой выгрузки — «обновить» без правок и без предупреждений", async () => {
    const parsed = await roundTrip("de", [monitor, paper]);
    const plan = planInventoryRows(parsed!.result.inventory, {
      existingHere: new Map([
        [numberKey(monitor.inventory_number), monitor.id],
        [numberKey(paper.inventory_number), paper.id],
      ]),
      existingElsewhere: new Map(),
      places: new Map([
        [placeKey("Büro 1"), PLACE],
        [placeKey("Lager Keller"), PLACE],
      ]),
      prefix: null,
      current: new Map([
        [monitor.id, current(monitor, "Büro 1")],
        [paper.id, current(paper, "Lager Keller")],
      ]),
    });
    expect(plan.map((r) => r.action)).toEqual(["update", "update"]);
    expect(plan.flatMap((r) => r.warnings)).toEqual([]);
    expect(plan.map((r) => r.values)).toEqual([{}, {}]);
  });

  it("слепой счёт: скрытый остаток уходит пустой ячейкой и при возврате ничего не трогает", async () => {
    const parsed = await roundTrip("de", [{ ...paper, quantity: null }]);
    expect(parsed!.result.inventory[0]).not.toHaveProperty("quantity");
  });

  it("непонятный вид не теряется молча: строка придёт в план и станет ошибкой", async () => {
    const buf = await buildTemplateWorkbook("de", {}, ["inventory"], {
      inventory: [{ ...inventoryExportRow(monitor), kind: "Gerät" }],
    });
    const parsed = await parseTemplateWorkbook(Buffer.from(buf));
    const row = parsed!.result.inventory[0];
    expect(row.kind).toBe("Gerät");
    const [plan] = planInventoryRows([{ ...row, record_id: undefined, inventory_number: "NEU-1" }], {
      existingHere: new Map(),
      existingElsewhere: new Map(),
      places: new Map([[placeKey("Büro 1"), PLACE]]),
      prefix: null,
    });
    expect(plan).toMatchObject({ action: "error", code: "kind_unknown" });
  });
});
