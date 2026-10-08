import { describe, expect, it } from "vitest";
import { cellText, isImageCell, type ReportDocument, type ReportSection, type TableBlock } from "@/lib/reports/document";
import type { InventoryCount, InventoryCountEntry, InventoryCountSignature } from "@/types/inventory";
import type { CountLineView } from "./count-query";
import { protocolDocument, protocolHidesExpected, redactBlindLines, signatureImageKey, type ProtocolData } from "./protocol-doc";

const ORG = "00000000-0000-4000-8000-000000000001";
const COUNT = "00000000-0000-4000-8000-0000000000c1";
const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const ANNA = "00000000-0000-4000-8000-0000000000b1";
const BEN = "00000000-0000-4000-8000-0000000000b2";

const SEAL = "a".repeat(64);
const OTHER_SEAL = "b".repeat(64);

function count(over: Partial<InventoryCount> = {}): InventoryCount {
  return {
    id: COUNT,
    organization_id: ORG,
    count_no: 3,
    title: "Jahresinventur 2026",
    method: "stichtag",
    reference_date: "2026-09-30",
    place_ids: null,
    blind_stock: true,
    instruction: "Alles zählen, nichts verschieben.",
    status: "closed",
    snapshot_on: "2026-10-01",
    started_at: "2026-10-01T08:00:00Z",
    started_by: ANNA,
    started_by_name: "Anna Weber",
    review_started_at: null,
    leader_name: "Ben Keller",
    closed_at: "2026-10-02T10:00:00Z",
    closed_by: BEN,
    annulled_at: null,
    annulled_by: null,
    annul_reason: null,
    company_wide: false,
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-02T10:00:00Z",
    ...over,
  };
}

function line(n: number, over: Partial<CountLineView> = {}): CountLineView {
  return {
    id: `l${n}`,
    organization_id: ORG,
    count_id: COUNT,
    line_no: n,
    item_id: `i${n}`,
    source: "snapshot",
    item_kind: "piece",
    inventory_number: `INV-0000${n}`,
    item_name: `Ding ${n}`,
    serial_number: null,
    unit: "pcs",
    place_id: P1,
    place_name: "Büro 1",
    place_detail: null,
    expected_qty: 1,
    expected_status: "active",
    difference_reason: null,
    resolution_note: null,
    apply_move: false,
    withdrawn_at: null,
    withdrawn_by: null,
    withdrawn_reason: null,
    same_as_line_id: null,
    counted_qty: null,
    difference: null,
    result: null,
    created_at: "2026-10-01T08:00:00Z",
    ...over,
  };
}

let seq = 0;
function entry(lineId: string, qty: number, over: Partial<InventoryCountEntry> = {}): InventoryCountEntry {
  seq += 1;
  return {
    id: `e${String(seq).padStart(3, "0")}`,
    organization_id: ORG,
    count_id: COUNT,
    line_id: lineId,
    counted_qty: qty,
    found_place_id: null,
    found_place_name: null,
    condition: null,
    note: null,
    is_recount: false,
    correction_reason: null,
    counted_by: ANNA,
    counter_name: "Anna Weber",
    device_recorded_at: null,
    created_at: `2026-10-01T09:${String(seq).padStart(2, "0")}:00Z`,
    ...over,
  };
}

function sig(id: string, over: Partial<InventoryCountSignature> = {}): InventoryCountSignature {
  return {
    id,
    organization_id: ORG,
    count_id: COUNT,
    role: "counter",
    signer_user_id: ANNA,
    captured_by: ANNA,
    signer_name: "Anna Weber",
    signature_path: `${ORG}/inventur/${COUNT}/${id}.png`,
    signed_at: "2026-10-02T09:30:00Z",
    status: "signed",
    unable_reason: null,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    created_at: "2026-10-02T09:30:00Z",
    ...over,
  };
}

/** Закрытый пересчёт со всеми видами строк. */
function closedData(): ProtocolData {
  seq = 0;
  const lines: CountLineView[] = [
    line(1, { result: "ok" }),
    line(2, { result: "missing", difference_reason: "lost" }),
    line(3, {
      item_kind: "stock",
      inventory_number: "INV-00003",
      item_name: "Papier A4",
      unit: "ream",
      place_id: P2,
      place_name: "Lager",
      expected_qty: 40,
      counted_qty: 35,
      difference: -5,
      result: "missing",
    }),
    line(4, {
      source: "added",
      item_name: "Beamer",
      inventory_number: "INV-00004",
      place_id: P2,
      place_name: "Lager",
      expected_qty: null,
      expected_status: null,
      result: "recorded",
    }),
    line(5, { place_id: P2, place_name: "Lager", item_name: "Kaffeemaschine", expected_status: "missing", result: "still_missing" }),
    line(6, {
      source: "added",
      item_name: "Beamer doppelt",
      place_id: P2,
      place_name: "Lager",
      expected_qty: null,
      expected_status: null,
      withdrawn_at: "2026-10-01T12:00:00Z",
      withdrawn_reason: "doppelt erfasst",
    }),
  ];
  const entries: InventoryCountEntry[] = [
    entry("l1", 1),
    entry("l2", 1), // ersetzt
    entry("l2", 0, { counted_by: BEN, counter_name: "Ben Keller", correction_reason: "lost", note: "lost" }),
    entry("l3", 35),
    entry("l4", 1),
    entry("l5", 0),
    entry("l6", 1),
  ];
  const signatures: InventoryCountSignature[] = [
    sig("s1"),
    sig("s2", { role: "leader", signer_user_id: BEN, signer_name: "Ben Keller" }),
    sig("s3", {
      signer_user_id: null,
      signer_name: "Carl Ohm",
      signature_path: null,
      status: "unable",
      unable_reason: "krank, nicht erreichbar",
      signed_at: null,
    }),
    sig("s4", {
      status: "voided",
      voided_at: "2026-10-02T09:00:00Z",
      void_reason: "falsches Feld",
      signed_at: "2026-10-02T08:50:00Z",
    }),
  ];
  return {
    company: "Sigma Spedition GmbH",
    location: "Depot Köln",
    timeZone: "Europe/Berlin",
    generatedAt: "2026-10-06T12:00:00Z",
    exportId: "11111111-1111-4111-8111-111111111111",
    count: count(),
    lines,
    entries,
    signatures,
    places: [
      { id: P1, name: "Büro 1", archived_at: null },
      { id: P2, name: "Lager", archived_at: null },
    ],
    counters: [
      { userId: ANNA, name: "Anna Weber" },
      { userId: BEN, name: "Ben Keller" },
    ],
  };
}

function texts(doc: ReportDocument): string[] {
  const out: string[] = [doc.title, doc.subject, doc.subjectShort, doc.period, doc.footerNote ?? ""];
  for (const t of doc.summary.tiles) out.push(t.label, t.value, t.note ?? "");
  for (const f of doc.summary.facts) out.push(f.label, f.value);
  for (const s of doc.sections) {
    out.push(s.title);
    for (const b of s.blocks) {
      if (b.kind === "kv") for (const r of b.rows) out.push(r.label, r.value);
      else if (b.kind === "note" || b.kind === "empty") out.push(b.text);
      else if (b.kind === "signline") out.push(b.label, b.name);
      else if (b.kind === "table") {
        if (b.title) out.push(b.title);
        out.push(...b.columns);
        for (const r of b.rows) for (const c of r) out.push(String(cellText(c) ?? ""));
      }
    }
  }
  return out;
}

const all = (doc: ReportDocument) => texts(doc).join("\n");
const section = (doc: ReportDocument, id: string): ReportSection => {
  const s = doc.sections.find((x) => x.id === id);
  if (!s) throw new Error(`no section ${id}: ${doc.sections.map((x) => x.id).join(",")}`);
  return s;
};
const tables = (s: ReportSection): TableBlock[] => s.blocks.filter((b): b is TableBlock => b.kind === "table");
const SEAL_OK = { stored: SEAL, actual: SEAL };

describe("protocolDocument — шапка", () => {
  it("печатает фирму, локацию, номер, вид, дату отчёта, руководителя, считающих и указание", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const facts = Object.fromEntries(doc.summary.facts.map((f) => [f.label, f.value]));
    const text = all(doc);
    expect(doc.title).toBe("Inventurprotokoll");
    expect(doc.company).toBe("Sigma Spedition GmbH");
    expect(text).toContain("Depot Köln");
    expect(text).toContain("Jahresinventur 2026");
    expect(text).toContain("Nr. 3");
    expect(text).toContain("Stichtagsinventur");
    expect(text).toContain("30.09.2026");
    expect(text).toContain("Ben Keller");
    expect(Object.values(facts).some((v) => v.includes("Anna Weber") && v.includes("Ben Keller"))).toBe(true);
    expect(text).toContain("Alles zählen, nichts verschieben.");
    expect(doc.pageLabel).toBe("Seite {n}/{total}");
  });

  it("zeigt Aufnahmeleiter und Zähler als eigene Zeilen und den Bereich", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const labels = doc.summary.facts.map((f) => f.label);
    expect(labels).toEqual(expect.arrayContaining(["Aufnahmeleiter", "Zähler", "Bereich", "Stichtag"]));
    const scope = doc.summary.facts.find((f) => f.label === "Bereich");
    expect(scope?.value).toBe("Ganzer Standort");
  });

  it("zählt bei gewählten Orten ihre Namen auf", () => {
    const data = closedData();
    data.count = count({ place_ids: [P2] });
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(doc.summary.facts.find((f) => f.label === "Bereich")?.value).toBe("Lager");
  });

  it("старый пересчёт (до 240): место рамки без строк — голое имя комнаты, как до 240", () => {
    // Повторная выдача закрытого старого протокола не должна меняться: живая полная
    // подпись («Depot Köln · Lager») появилась только с 240. Комната без строк в рамке
    // печатается так, как печаталась — своим именем.
    const data = closedData();
    data.count = count({ place_ids: [P2] });
    data.lines = data.lines.filter((l) => l.place_id !== P2);
    data.places = [
      { id: P1, name: "Depot Köln · Büro 1", rawName: "Büro 1", archived_at: null },
      { id: P2, name: "Depot Köln · Lager", rawName: "Lager", archived_at: null },
    ];
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(doc.summary.facts.find((f) => f.label === "Bereich")?.value).toBe("Lager");
  });

  it("пересчёт фирмы: место рамки без строк — живая полная подпись", () => {
    const data = closedData();
    data.count = count({ company_wide: true, place_ids: [P2] });
    data.lines = data.lines.filter((l) => l.place_id !== P2);
    data.places = [
      { id: P1, name: "Depot Köln · Büro 1", rawName: "Büro 1", archived_at: null },
      { id: P2, name: "Depot Köln · Lager", rawName: "Lager", archived_at: null },
    ];
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(doc.summary.facts.find((f) => f.label === "Bereich")?.value).toBe("Depot Köln · Lager");
  });

  it("место рамки удалено вместе с локацией (R19): в «Bereich» его нет, а не «—»", () => {
    // Депо, чьё место было лишь в рамке закрытого пересчёта, удаляется; его id остаётся в
    // place_ids. Протокол видит все живые места рамки (full view), значит id без снимка и без
    // места — удалённое место без строк: ничего не посчитано, печатать нечего.
    const data = closedData();
    data.count = count({ company_wide: true, place_ids: [P1, "99999999-9999-4999-8999-999999999999"] });
    data.lines = data.lines.filter((l) => l.place_id === P1).map((l) => ({ ...l, place_name: "Zentrale · Büro 1" }));
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(doc.summary.facts.find((f) => f.label === "Bereich")?.value).toBe("Zentrale · Büro 1");
  });

  it("places fact from line snapshots", () => {
    // Пересчёт фирмы: «Orte» (не «Standort») — подписи мест из снимков строк, а не живые подписи
    // (локацию переименовали после закрытия — повторная выдача выглядит так же).
    const data = closedData();
    data.count = count({ company_wide: true, place_ids: [P1, P2] });
    data.lines = data.lines.map((l) => ({
      ...l,
      place_name: l.place_id === P1 ? "Depot Süd · Büro 1" : "Zentrale · Lager",
    }));
    data.places = [
      { id: P1, name: "Depot Nord · Büro 1", archived_at: null },
      { id: P2, name: "Zentrale · Lager", archived_at: null },
    ];
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(doc.summary.facts.find((f) => f.label === "Standort")).toBeUndefined();
    const fact = doc.summary.facts.find((f) => f.label === "Orte")?.value;
    expect(fact).toBe("Depot Süd · Büro 1, Zentrale · Lager");
    expect(all(doc)).not.toContain("Depot Köln");
    expect(all(doc)).not.toContain("Depot Nord");
    // «Bereich» тоже из снимков, где строка есть.
    expect(doc.summary.facts.find((f) => f.label === "Bereich")?.value).toBe("Depot Süd · Büro 1, Zentrale · Lager");
  });
});

describe("protocolDocument — Positionen", () => {
  it("gruppiert nummerierte Zeilen nach Orten, je Ort eine Tabelle", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const t = tables(section(doc, "lines"));
    expect(t.map((x) => x.title)).toEqual(["Büro 1", "Lager"]);
    const nr = (x: TableBlock) => x.rows.map((r) => String(cellText(r[0]))).filter((v) => v !== "");
    expect(nr(t[0])).toEqual(["1", "2"]);
    expect(nr(t[1])).toEqual(["3", "4", "5", "6"]);
    expect(t[0].columns).toEqual(["Nr.", "Inv.-Nr.", "Gegenstand", "Soll", "Ist", "Diff.", "Ergebnis / Vermerk"]);
  });

  it("druckt Soll, Ist und Differenz der Verbrauchsware mit Einheit", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const row = tables(section(doc, "lines"))[1].rows.find((r) => cellText(r[0]) === "3")!;
    expect(String(cellText(row[3]))).toContain("40");
    expect(String(cellText(row[4]))).toContain("35");
    expect(String(cellText(row[5]))).toMatch(/-5|−5/);
    expect(String(cellText(row[6]))).toContain("Fehlt");
    // Verbrauch ist der Standardgrund bei Minus.
    expect(String(cellText(row[6]))).toContain("Verbrauch");
  });

  it("streicht ersetzte Zählungen durch, mit Zähler, Zeitpunkt und Grund", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const t0 = tables(section(doc, "lines"))[0];
    const struck = t0.rows.filter((r) => r.some((c) => typeof c === "object" && c !== null && "struck" in c && c.struck));
    expect(struck).toHaveLength(1);
    const text = struck[0].map((c) => String(cellText(c) ?? "")).join(" | ");
    expect(text).toContain("Anna Weber");
    expect(text).toContain("01.10.2026");
    expect(text).toContain("Verloren"); // Grund der Ersetzung (Code lost → Klartext)
    // Die gültige Zählung steht davor und ist nicht durchgestrichen.
    const effRow = t0.rows.find((r) => cellText(r[0]) === "2")!;
    expect(effRow.some((c) => typeof c === "object" && c !== null && "struck" in c && c.struck)).toBe(false);
    expect(String(cellText(effRow[6]))).toContain("Ben Keller");
  });

  it("markiert bei der Inventur ergänzte Zeilen", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const row = tables(section(doc, "lines"))[1].rows.find((r) => cellText(r[0]) === "4")!;
    expect(String(cellText(row[2]))).toContain("während der Inventur ergänzt");
  });

  it("streicht zurückgenommene Zeilen mit Grund durch", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const row = tables(section(doc, "lines"))[1].rows.find((r) => String(cellText(r[0])) === "6")!;
    expect(row.every((c) => typeof c === "object" && c !== null && "struck" in c && c.struck)).toBe(true);
    expect(row.map((c) => String(cellText(c) ?? "")).join(" ")).toContain("doppelt erfasst");
  });

  it("zeigt Zeilen, die auf eine andere Zeile verweisen, als «dieselbe Sache»", () => {
    const data = closedData();
    data.lines.push(line(7, { place_id: P2, place_name: "Lager", item_name: "Beamer 2", source: "added", same_as_line_id: "l4", expected_status: null, expected_qty: null }));
    const doc = protocolDocument(data, "de", SEAL_OK);
    const row = tables(section(doc, "lines"))[1].rows.find((r) => String(cellText(r[0])) === "7")!;
    expect(row.map((c) => String(cellText(c) ?? "")).join(" ")).toContain("dieselbe Sache wie Nr. 4");
  });
});

describe("protocolDocument — Blöcke eines abgeschlossenen Protokolls", () => {
  it("führt Fehlbestand, Weiterhin vermisst und Bei Erstaufnahme erfasst", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const titles = doc.sections.map((s) => s.title);
    expect(titles).toEqual(expect.arrayContaining(["Fehlbestand", "Weiterhin vermisst", "Bei Erstaufnahme erfasst"]));

    const shortage = tables(section(doc, "shortage"))[0];
    expect(shortage.rows.map((r) => String(cellText(r[0])))).toEqual(["2", "3"]);
    const stock = shortage.rows.find((r) => cellText(r[0]) === "3")!;
    expect(stock.map((c) => String(cellText(c) ?? "")).join(" ")).toContain("5");

    const still = tables(section(doc, "still-missing"))[0];
    expect(still.rows.map((r) => String(cellText(r[0])))).toEqual(["5"]);

    const recorded = tables(section(doc, "recorded"))[0];
    expect(recorded.rows.map((r) => String(cellText(r[0])))).toEqual(["4"]);
  });

  it("schreibt «Keine Einträge» statt einer leeren Tabelle", () => {
    const data = closedData();
    data.lines = data.lines.filter((l) => l.line_no === 1).map((l) => ({ ...l }));
    data.entries = data.entries.filter((e) => e.line_id === "l1");
    const doc = protocolDocument(data, "de", SEAL_OK);
    const s = section(doc, "shortage");
    expect(tables(s)).toHaveLength(0);
    expect(s.blocks.some((b) => b.kind === "empty")).toBe(true);
  });

  it("zählt die Blöcke in den Kacheln der ersten Seite", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const tile = (label: string) => doc.summary.tiles.find((t) => t.label === label)?.value;
    expect(tile("Fehlbestand")).toBe("2");
    expect(tile("Weiterhin vermisst")).toBe("1");
    expect(tile("Bei Erstaufnahme erfasst")).toBe("1");
  });
});

describe("protocolDocument — Unterschriften", () => {
  it("setzt das Unterschriftsbild in die Zelle, «Unterschrift nicht möglich» mit Grund", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const t = tables(section(doc, "signatures"))[0];
    expect(t.columns).toEqual(["Rolle", "Name", "Zeitpunkt", "Unterschrift"]);
    const anna = t.rows.find((r) => cellText(r[1]) === "Anna Weber")!;
    const cell = anna[3];
    expect(isImageCell(cell) && cell.image?.key).toBe(signatureImageKey("s1"));
    const carl = t.rows.find((r) => cellText(r[1]) === "Carl Ohm")!;
    expect(String(cellText(carl[3]))).toBe("Unterschrift nicht möglich: krank, nicht erreichbar");
    expect(isImageCell(carl[3]) && carl[3].image).toBeNull();
    // Rollen
    expect(String(cellText(t.rows.find((r) => cellText(r[1]) === "Ben Keller")![0]))).toBe("Aufnahmeleiter");
  });

  it("führt ungültig gemachte Unterschriften unter Berichtigungen, ohne Bild", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const corr = tables(section(doc, "corrections"))[0];
    expect(corr.rows).toHaveLength(1);
    expect(corr.rows[0].map((c) => String(cellText(c) ?? "")).join(" ")).toContain("falsches Feld");
    const sigRows = tables(section(doc, "signatures"))[0].rows;
    expect(sigRows.some((r) => String(cellText(r[1])) === "Anna Weber" && !isImageCell(r[3]))).toBe(false);
    // Die ungültige Unterschrift hat keinen Platz in der Unterschriftenliste.
    expect(sigRows).toHaveLength(3);
  });

  it("nennt einen Zähler ohne Unterschrift in der Liste", () => {
    const data = closedData();
    data.counters.push({ userId: null, name: "Dora Kern" });
    data.entries.push(entry("l1", 1, { counted_by: null, counter_name: "Dora Kern" }));
    const doc = protocolDocument(data, "de", SEAL_OK);
    const row = tables(section(doc, "signatures"))[0].rows.find((r) => cellText(r[1]) === "Dora Kern")!;
    expect(String(cellText(row[3]))).toBe("nicht unterschrieben");
  });

  it("sagt, wenn Unterschriftsbilder fehlen", () => {
    const data = closedData();
    data.missingSignatureIds = ["s1"];
    const doc = protocolDocument(data, "de", SEAL_OK);
    expect(all(doc)).toContain("1 Unterschrift");
  });
});

describe("protocolDocument — Prüfsumme", () => {
  it("druckt Dokument-ID und Prüfsumme; stimmt sie, steht das da", () => {
    const doc = protocolDocument(closedData(), "de", SEAL_OK);
    const text = all(doc);
    expect(text).toContain("11111111-1111-4111-8111-111111111111");
    expect(text).toContain(SEAL);
    expect(text).toContain("stimmt mit dem Stand beim Abschluss überein");
    expect(text).not.toContain("verändert");
    expect(doc.summary.tiles.some((t) => t.tone === "alert")).toBe(false);
  });

  it("schreibt «verändert» und warnt auf der ersten Seite, wenn die Summen auseinanderlaufen", () => {
    const doc = protocolDocument(closedData(), "de", { stored: SEAL, actual: OTHER_SEAL });
    const text = all(doc);
    expect(text).toContain("verändert");
    expect(text).toContain(SEAL); // Prüfsumme beim Abschluss
    expect(text).toContain(OTHER_SEAL);
    const alert = doc.summary.tiles.find((t) => t.tone === "alert");
    expect(alert?.value).toBe("verändert");
  });

  it("sagt, wenn beim Abschluss keine Prüfsumme gespeichert wurde", () => {
    const doc = protocolDocument(closedData(), "de", { stored: null, actual: SEAL });
    expect(all(doc)).toContain("keine Prüfsumme gespeichert");
    expect(all(doc)).not.toContain("verändert");
  });

  it("behauptet keine Änderung, wenn die Prüfsumme jetzt nicht berechnet werden konnte", () => {
    const doc = protocolDocument(closedData(), "de", { stored: SEAL, actual: null });
    expect(all(doc)).toContain("nicht berechnet werden");
    expect(all(doc)).not.toContain("verändert");
  });
});

describe("protocolDocument — Berichtigungen und Erfassung (Nähte 1, 2)", () => {
  it("druckt eine durch neue Unterschrift ersetzte Unterschrift in Worten, nie den Code 'superseded'", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const data = closedData();
      data.signatures.push(
        sig("s5", {
          status: "voided",
          voided_at: "2026-10-02T09:20:00Z",
          void_reason: "superseded",
          signed_at: "2026-10-02T09:10:00Z",
        }),
      );
      const doc = protocolDocument(data, locale, SEAL_OK);
      expect(all(doc)).not.toContain("superseded");
      if (locale === "de") expect(all(doc)).toContain("durch neue Unterschrift ersetzt");
    }
  });

  it("Vorläufig: Zeile der Begehung zu einem Gegenstand aus dem Bestand — «gefunden», neu angelegt — «erfasst»", () => {
    const data = closedData();
    data.count = count({ status: "counting", closed_at: null, closed_by: null, blind_stock: false });
    data.lines = data.lines.map((l) => ({ ...l, result: null }));
    data.signatures = data.signatures.filter((s) => s.status !== "voided");
    const row = (doc: ReportDocument) =>
      tables(section(doc, "lines"))
        .flatMap((t) => t.rows)
        .find((r) => cellText(r[0]) === "4")!
        .map((c) => String(cellText(c) ?? ""))
        .join(" | ");
    // i4 war schon im Bestand (kein «created» dieser Inventur) → gefunden.
    const existed = protocolDocument({ ...data, createdItemIds: new Set() }, "de", { stored: null, actual: null });
    expect(row(existed)).toContain("Wieder gefunden");
    // i4 hat diese Inventur angelegt → erfasst.
    const created = protocolDocument({ ...data, createdItemIds: new Set(["i4"]) }, "de", { stored: null, actual: null });
    expect(row(created)).toContain("Erstmals erfasst");
    expect(row(created)).not.toContain("Wieder gefunden");
  });
});

describe("protocolDocument — offene und annullierte Inventur", () => {
  function openData(blind: boolean): ProtocolData {
    const data = closedData();
    data.count = count({ status: "counting", closed_at: null, closed_by: null, blind_stock: blind });
    data.lines = data.lines.map((l) => ({ ...l, result: null }));
    data.signatures = data.signatures.filter((s) => s.status !== "voided");
    return data;
  }

  it("druckt «Vorläufig» ohne Prüfsumme", () => {
    const doc = protocolDocument(openData(false), "de", { stored: null, actual: SEAL });
    const text = all(doc);
    expect(text).toContain("Vorläufig");
    expect(doc.footerNote).toContain("Vorläufig");
    expect(text).not.toContain(SEAL);
    expect(text).toContain("keine Prüfsumme");
    expect(doc.summary.tiles[0].label).toBe("Vorläufig");
    // Keine Ergebnisblöcke vor dem Abschluss.
    expect(doc.sections.some((s) => s.id === "shortage")).toBe(false);
  });

  it("lässt bei verdecktem Zählen Soll und Differenz der Verbrauchsware weg", () => {
    const doc = protocolDocument(openData(true), "de", { stored: null, actual: null });
    const t = tables(section(doc, "lines"));
    for (const table of t) {
      expect(table.columns).not.toContain("Soll");
      expect(table.columns).not.toContain("Diff.");
    }
    const text = all(doc);
    // 40 (Soll der Verbrauchsware) und «Fehlt» dürfen nirgends stehen.
    expect(text).not.toMatch(/\b40\b/);
    const stockRow = t[1].rows.find((r) => cellText(r[0]) === "3")!;
    expect(stockRow.map((c) => String(cellText(c) ?? "")).join(" ")).not.toContain("Fehlt");
    expect(String(cellText(stockRow[stockRow.length - 2]))).toContain("35");
  });

  it("schneidet die Sollmenge im Datenstand heraus, bevor das Dokument gebaut wird", () => {
    const data = openData(true);
    const redacted = redactBlindLines(data.count, data.lines);
    const stock = redacted.find((l) => l.item_kind === "stock")!;
    expect("expected_qty" in stock).toBe(false);
    expect("counted_qty" in stock).toBe(false);
    expect("difference" in stock).toBe(false);
    // Einzelstücke bleiben unberührt; ein abgeschlossener Stand wird nicht angefasst.
    expect(redacted.find((l) => l.item_kind === "piece")).toBe(data.lines.find((l) => l.item_kind === "piece"));
    expect(redactBlindLines(count({ status: "closed" }), data.lines)).toBe(data.lines);
    // Und das Dokument aus dem geschwärzten Stand kennt die Zahl nicht.
    const doc = protocolDocument({ ...data, lines: redacted }, "de", { stored: null, actual: null });
    expect(all(doc)).not.toMatch(/\b40\b/);
    expect(all(doc)).toContain("35");
  });

  it("zeigt bei offener Inventur ohne Verdecken die Sollmengen", () => {
    const doc = protocolDocument(openData(false), "de", { stored: null, actual: null });
    expect(tables(section(doc, "lines"))[0].columns).toContain("Soll");
    expect(protocolHidesExpected(openData(false).count)).toBe(false);
  });

  it("verdeckt auch in der Prüfung, nicht mehr nach dem Abschluss", () => {
    expect(protocolHidesExpected(count({ status: "counting", blind_stock: true }))).toBe(true);
    expect(protocolHidesExpected(count({ status: "review", blind_stock: true }))).toBe(true);
    expect(protocolHidesExpected(count({ status: "closed", blind_stock: true }))).toBe(false);
    expect(protocolHidesExpected(count({ status: "annulled", blind_stock: true }))).toBe(false);
  });

  it("bei annulliertem Protokoll steht die Plakette mit Grund ganz oben", () => {
    const data = closedData();
    data.count = count({
      status: "annulled",
      closed_at: null,
      closed_by: null,
      annulled_at: "2026-10-03T08:00:00Z",
      annulled_by: BEN,
      annul_reason: "Falsche Fläche gezählt",
    });
    const doc = protocolDocument(data, "de", { stored: null, actual: null });
    expect(doc.sections[0].id).toBe("status");
    const first = doc.sections[0].blocks[0];
    expect(first.kind === "note" && first.text).toContain("Falsche Fläche gezählt");
    expect(first.kind === "note" && first.text).toContain("03.10.2026");
    expect(doc.summary.tiles[0]).toMatchObject({ label: "Annulliert", tone: "alert", note: "Falsche Fläche gezählt" });
    expect(doc.sections.some((s) => s.id === "shortage")).toBe(false);
    expect(all(doc)).not.toContain("verändert");
  });
});

describe("protocolDocument — Sprachen", () => {
  it("baut alle sechs Sprachen ohne unbekannte Schlüssel", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const doc = protocolDocument(closedData(), locale, { stored: SEAL, actual: OTHER_SEAL });
      expect(doc.locale).toBe(locale);
      expect(all(doc)).not.toMatch(/\binvProto[A-Za-z]*/);
    }
  });
});
