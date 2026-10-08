// @vitest-environment node
// Колонки PDF выгрузки (портретный A4) не наезжают друг на друга: слова в отчётах не
// переносятся (registerHyphenationCallback → [word]), поэтому каждое слово клетки
// обязано влезть в ширину своей колонки. Меряем настоящими TTF отчёта (fontkit):
// шапка — Noto Sans Bold 7 pt, тело — Regular 8 pt, отступы клетки 3 + 3 pt.
// Свободный текст (название, место) сюда не входит — его ширину задаёт человек; входят
// словари (категория, единица, причина), даты, суммы, «ausgeblendet» и подписи шапки.
import { readFileSync } from "node:fs";
import { create } from "fontkit";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { cellText, type TableBlock } from "@/lib/reports/document";
import { DISPOSAL_REASONS, ITEM_CATEGORIES, ITEM_UNITS, type DisposalReason, type ItemCategory } from "@/types/inventory";
import { buildInventoryDocument, type ExportDocLabels } from "./export-rows-document";
import { exportSections, type ExportItem, type ExportLocation } from "./export-rows";
import { INV_CATEGORY_KEY, INV_DISPOSAL_KEY, INV_UNIT_KEY } from "./labels";

const DIR = "src/lib/reports/render/fonts";
type Face = { unitsPerEm: number; layout(s: string): { glyphs: { advanceWidth: number }[] } };
const regular = create(readFileSync(`${DIR}/NotoSans-Regular.ttf`)) as unknown as Face;
const bold = create(readFileSync(`${DIR}/NotoSans-Bold.ttf`)) as unknown as Face;
const width = (f: Face, s: string, size: number) =>
  (f.layout(s).glyphs.reduce((a, g) => a + g.advanceWidth, 0) / f.unitsPerEm) * size;

const CONTENT_W = 595.28 - 2 * 42; // pdf.tsx: PAGE_W − 2 × MARGIN_X
const PAD = 6;

const labels: ExportDocLabels = {
  category: (c) => t("de", INV_CATEGORY_KEY[c]),
  unit: (u) => t("de", INV_UNIT_KEY[u]),
  reason: (r) => t("de", INV_DISPOSAL_KEY[r]),
};

function item(i: number, over: Partial<ExportItem> = {}): ExportItem {
  return {
    id: `i${i}`, inventory_number: `INV-${String(i).padStart(4, "0")}`, name: "Laptop", kind: "stock",
    category: ITEM_CATEGORIES[i % ITEM_CATEGORIES.length] as ItemCategory, manufacturer: null, model: null,
    serial_number: null, place_id: "r1", place_label: "Zentrale · Büro", last_counted_on: "2026-12-31",
    purchased_on: "2025-12-31", unit_cost_net: 12345.67, supplier: null, invoice_number: null,
    quantity: 4, unit: ITEM_UNITS[i % ITEM_UNITS.length], status: "active", disposed_on: null,
    disposal_reason: null, disposal_proceeds_net: null, ...over,
  };
}

const locs: ExportLocation[] = [
  { id: "l1", kind: "location", label: "Zentrale", included: true, countStatus: "counting", countedOn: null },
];
// Все категории и единицы, слепой остаток («ausgeblendet»), шестизначная сумма, все причины.
const active = [
  ...ITEM_CATEGORIES.map((_, i) => item(i)),
  ...ITEM_UNITS.map((_, i) => item(100 + i)),
  item(200, { quantityHidden: true }),
];
const disposed = DISPOSAL_REASONS.map((r, i) =>
  item(300 + i, {
    status: "disposed", disposed_on: "2026-12-31", disposal_reason: r as DisposalReason, disposal_proceeds_net: 12345.67,
  }),
);
const doc = buildInventoryDocument(exportSections(active, disposed, 2026, locs), {
  company: "ACME", today: "2027-01-15", labels, compact: true,
});
const FREE_TEXT = new Set(["Bezeichnung", "Ort"]);

const tables = doc.sections.flatMap((s) =>
  s.blocks.filter((b): b is TableBlock => b.kind === "table" && !!b.colWidths).map((b) => [s.id, b] as const),
);

describe("PDF выгрузки «Инвентаря»: слова влезают в свои колонки", () => {
  it("есть таблицы с заданными ширинами (вещи и списанные)", () => {
    expect(tables.map(([id]) => id)).toEqual(expect.arrayContaining(["active", "disposed"]));
    // Данные-образец действительно содержат худшие слова, иначе проверка ниже пустая.
    const active = tables.find(([id]) => id === "active")![1];
    const words = active.rows.flatMap((r) => r.map((c) => String(cellText(c) ?? "")));
    expect(words).toEqual(expect.arrayContaining(["Verbrauchsartikel", "ausgeblendet"]));
  });

  it.each(tables)("%s: ширины в сумме 100 %%", (_id, table) => {
    const sum = table.colWidths!.reduce((a, w) => a + parseFloat(w), 0);
    expect(sum).toBeCloseTo(100, 5);
  });

  it.each(tables)("%s: ни одно слово не шире колонки", (_id, table) => {
    const over: string[] = [];
    table.columns.forEach((col, ci) => {
      const room = (parseFloat(table.colWidths![ci]) / 100) * CONTENT_W - PAD;
      const check = (word: string, w: number) => {
        if (w > room) over.push(`${col}: «${word}» ${w.toFixed(1)} pt > ${room.toFixed(1)} pt`);
      };
      for (const word of col.split(/\s+/)) check(word, width(bold, word, 7));
      if (FREE_TEXT.has(col)) return;
      for (const row of table.rows) {
        const text = cellText(row[ci]);
        if (text == null) continue;
        for (const word of String(text).split(/\s+/).filter(Boolean)) check(word, width(regular, word, 8));
      }
    });
    expect(over).toEqual([]);
  });
});
