import { describe, expect, it } from "vitest";
import { buildInventoryDocument, countStatusText, type ExportDocLabels } from "./export-rows-document";
import { exportSections, type ExportItem, type ExportLocation } from "./export-rows";
import { cellText, type TableBlock } from "@/lib/reports/document";

const labels: ExportDocLabels = { category: (c) => `cat:${c}`, unit: (u) => `unit:${u}`, reason: (r) => `why:${r}` };

function it_(id: string, over: Partial<ExportItem> = {}): ExportItem {
  return {
    id, inventory_number: `INV-${id}`, name: `Laptop ${id}`, kind: "piece", category: "it", manufacturer: "Dell",
    model: "XPS", serial_number: "SN1", place_id: "r1", place_label: "Zentrale · Büro", last_counted_on: "2026-12-31",
    purchased_on: "2025-03-04",
    unit_cost_net: 799.5, supplier: "Foo GmbH", invoice_number: "R-1", quantity: 1, unit: "pcs", status: "active",
    disposed_on: null, disposal_reason: null, disposal_proceeds_net: null, ...over,
  };
}
const locs: ExportLocation[] = [
  { id: "l1", kind: "location", label: "Zentrale", included: true, countStatus: "closed", countedOn: "2026-12-31" },
  { id: "l2", kind: "location", label: "Depot Süd", included: false, countStatus: null },
  { id: "shared", kind: "shared", label: "", included: true, countStatus: null },
];

function tables(doc: ReturnType<typeof buildInventoryDocument>, id: string) {
  return doc.sections.find((s) => s.id === id)!.blocks.filter((b): b is TableBlock => b.kind === "table");
}

describe("buildInventoryDocument", () => {
  const s = exportSections(
    [it_("1"), it_("2", { status: "missing" }), it_("3", { kind: "stock", unit: "box", quantity: 4, unit_cost_net: 10 })],
    [it_("4", { status: "disposed", disposed_on: "2026-06-01", disposal_reason: "sold", disposal_proceeds_net: 120 })],
    2026,
    locs,
  );

  it("разделы: локации, активные, пропавшие, списанные, пояснения", () => {
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: false });
    expect(doc.sections.map((x) => x.id)).toEqual(["locations", "active", "missing", "disposed", "notes"]);
    expect(doc.locale).toBe("de");
    expect(doc.period).toBe("Stand: 03.02.2027");
    expect(doc.subject).toBe("Geschäftsjahr 2026");
  });

  it("неполная выгрузка заявлена в шапке, в локациях и в фактах", () => {
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const loc = doc.sections[0];
    expect(loc.blocks[0]).toMatchObject({ kind: "note" });
    expect((loc.blocks[0] as { text: string }).text).toContain("unvollständig");
    const rows = (tables(doc, "locations")[0].rows).map((r) => r.map(cellText));
    expect(rows).toEqual([
      ["Zentrale", "einbezogen", "Inventur abgeschlossen (Stichtag 31.12.2026)"],
      ["Depot Süd", "ohne Zugriff — nicht enthalten", "—"],
      ["Gemeinsame Orte der Firma", "einbezogen", "Noch keine Inventur"],
    ]);
    // Standorte zählen nur Standorte, nicht die gemeinsamen Orte.
    expect(doc.summary.facts.find((f) => f.label === "Standorte")?.value).toBe("1 von 2 enthalten (unvollständig)");
  });

  it("Ort — полная подпись места; последняя Inventur вещи — своей колонкой", () => {
    for (const compact of [false, true]) {
      const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact });
      const t = tables(doc, "active")[0];
      const ort = t.columns.indexOf("Ort");
      expect(ort).toBeGreaterThan(0);
      expect(t.columns).not.toContain("Standort");
      expect(cellText(t.rows[0][ort])).toBe("Zentrale · Büro");
      const last = t.columns.findIndex((c) => c.includes("Inventur"));
      expect(cellText(t.rows[0][last])).toBe("31.12.2026");
    }
  });

  it("Excel-вариант: все колонки; цена за единицу, значение, GWG только у штучных", () => {
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const t = tables(doc, "active")[0];
    expect(t.columns).toHaveLength(15);
    const piece = t.rows[0];
    const stock = t.rows[1];
    expect(cellText(piece[13])).toBe("bis 800 €");
    expect(cellText(stock[13])).toBe("");
    expect(piece[7]).toMatchObject({ n: 799.5, fmt: "money" });
    expect(stock[10]).toMatchObject({ n: 40, fmt: "money" }); // 4 × 10
    // Строка «Summe» последняя, сумма под «Wert netto».
    const sum = t.rows[t.rows.length - 1];
    expect(sum[0]).toBe("Summe");
    expect(sum[10]).toMatchObject({ n: 839.5 });
  });

  it("PDF-вариант: узкие колонки, число колонок в строке совпадает с шапкой", () => {
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: true });
    for (const id of ["active", "missing", "disposed"]) {
      for (const t of tables(doc, id)) {
        for (const r of t.rows) expect(r).toHaveLength(t.columns.length);
        expect(t.numeric).toHaveLength(t.columns.length);
        if (t.colWidths) expect(t.colWidths).toHaveLength(t.columns.length);
      }
    }
  });

  it("списанные: дата, причина, выручка и итог выручки", () => {
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const t = tables(doc, "disposed")[0];
    expect(cellText(t.rows[0][11])).toBe("01.06.2026");
    expect(cellText(t.rows[0][12])).toBe("why:sold");
    expect(t.rows[t.rows.length - 1][13]).toMatchObject({ n: 120 });
    expect(doc.sections.find((x) => x.id === "disposed")!.title).toBe("Ausgemustert 2026");
  });

  it("пустые разделы — честная строка, а не пустая таблица", () => {
    const empty = exportSections([], [], 2026, [locs[0], locs[2]]);
    const doc = buildInventoryDocument(empty, { company: "ACME", today: "2027-02-03", labels, compact: false });
    for (const id of ["active", "missing", "disposed"]) {
      const blocks = doc.sections.find((x) => x.id === id)!.blocks;
      expect(blocks[blocks.length - 1]).toMatchObject({ kind: "empty" });
      expect(blocks.some((b) => b.kind === "table")).toBe(false);
    }
    expect((doc.sections[0].blocks[0] as { text: string }).text).toContain("Alle Standorte");
  });
});

describe("слепой счёт в документе", () => {
  const hiddenSections = exportSections(
    [it_("1"), it_("5", { kind: "stock", unit: "box", quantity: 4, unit_cost_net: 10, quantityHidden: true })],
    [],
    2026,
    [locs[0]],
  );
  const NOTE = "Bestand während laufender Blind-Inventur ausgeblendet";

  it("в разделе локаций стоит пометка; в Excel количество и значение пустые", () => {
    const doc = buildInventoryDocument(hiddenSections, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const notes = doc.sections[0].blocks.filter((b) => b.kind === "note").map((b) => (b as { text: string }).text);
    expect(notes.some((n) => n.includes(NOTE))).toBe(true);
    const row = tables(doc, "active")[0].rows[1];
    expect(row[8]).toMatchObject({ n: null });
    expect(row[10]).toBeNull();
  });

  it("в PDF вместо остатка слово «ausgeblendet»", () => {
    const doc = buildInventoryDocument(hiddenSections, { company: "ACME", today: "2027-02-03", labels, compact: true });
    const row = tables(doc, "active")[0].rows[1];
    expect(cellText(row[6])).toContain("ausgeblendet");
  });

  it("без слепого счёта пометки нет", () => {
    const s = exportSections([it_("1")], [], 2026, [locs[0]]);
    const doc = buildInventoryDocument(s, { company: "ACME", today: "2027-02-03", labels, compact: false });
    const notes = doc.sections[0].blocks.filter((b) => b.kind === "note").map((b) => (b as { text: string }).text);
    expect(notes.some((n) => n.includes("Blind-Inventur"))).toBe(false);
  });
});

describe("countStatusText", () => {
  it("все состояния", () => {
    expect(countStatusText(null)).toBe("Noch keine Inventur");
    expect(countStatusText("counting")).toBe("Inventur läuft");
    expect(countStatusText("review")).toBe("Inventur in Prüfung");
    expect(countStatusText("closed")).toBe("Inventur abgeschlossen");
  });
});
