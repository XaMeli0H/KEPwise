// Inventarverzeichnis für den Steuerberater — нейтральный документ отчёта
// (src/lib/reports/document.ts): один на Excel и PDF, поэтому содержание совпадает.
//
// Документ ВСЕГДА немецкий: его читает Steuerberater (так же устроены выгрузки
// Marktzugang), а язык интерфейса человека к нему отношения не имеет. Подписи
// справочников (категория, единица, причина) приходят готовыми строками из
// `labels` — маршрут подставляет немецкий словарь.
//
// Инвентарь общий на фирму (240): колонка «Ort» — полная подпись места («Potsdam ·
// Lager»), шапка — места-локации фирмы (вошедшие и «ohne Zugriff») и общие места;
// «Letzte Inventur» вещи — по строкам пересчётов, старых и новых (спек 08.10, § 7).
//
// PDF — портретный A4: 15 колонок в него не лезут, поэтому у PDF вариант
// `compact` (описание, производитель, модель и серийный в одной клетке; поставщик
// и счёт — только в Excel, с пометкой). Excel получает все поля отдельными колонками.
import { fileDate } from "@/lib/export/file-name";
import type { NumCell, ReportBlock, ReportDocument, ReportSection, TableBlock, TableCell } from "@/lib/reports/document";
import type { DisposalReason, ItemCategory, ItemUnit } from "@/types/inventory";
import type { ExportRow, ExportSections, GwgHint, SectionTotals } from "./export-rows";

export interface ExportDocLabels {
  category: (c: ItemCategory) => string;
  unit: (u: ItemUnit) => string;
  reason: (r: DisposalReason) => string;
}

export interface ExportDocOptions {
  company: string;
  /** День выгрузки, ISO (Stand). */
  today: string;
  labels: ExportDocLabels;
  /** Узкий вариант для PDF. */
  compact: boolean;
}

const DE = "de-DE";
const moneyText = (n: number) =>
  `${new Intl.NumberFormat(DE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} €`;
const qtyText = (n: number) => new Intl.NumberFormat(DE, { maximumFractionDigits: 2 }).format(n);

const money = (n: number | null): NumCell | null => (n == null ? null : { n, text: moneyText(n), fmt: "money" });
const HIDDEN = "ausgeblendet";
/** Остаток: скрытый слепым счётом — пустая ячейка в Excel и слово в PDF. */
const qty = (n: number | null): NumCell =>
  n == null ? { n: null, text: HIDDEN, fmt: "decimal" } : { n, text: qtyText(n), fmt: "decimal" };

const GWG_TEXT: Record<Exclude<GwgHint, null>, string> = {
  le250: "bis 250 €",
  gwg: "bis 800 €",
  over800: "über 800 €",
};

/** Состояние пересчёта локации — как печатается в шапке. */
export function countStatusText(status: string | null, countedOn?: string | null): string {
  switch (status) {
    case "counting":
      return "Inventur läuft";
    case "review":
      return "Inventur in Prüfung";
    case "closed":
      return countedOn ? `Inventur abgeschlossen (Stichtag ${fileDate(countedOn)})` : "Inventur abgeschlossen";
    default:
      return "Noch keine Inventur";
  }
}

const join = (parts: (string | null | undefined)[], sep: string) => parts.filter((p) => p && p.trim()).join(sep);

/** Подпись строки общих мест фирмы в шапке. */
const SHARED_PLACES = "Gemeinsame Orte der Firma";
const NOT_INCLUDED = "ohne Zugriff — nicht enthalten";

function itemColumns(compact: boolean): { columns: string[]; numeric: boolean[]; widths?: string[] } {
  if (compact) {
    return {
      // «GWG» короче «GWG-Hinweis»: с колонкой «Inventur» шапка иначе наезжает на соседку.
      // Слова в PDF не переносятся, поэтому ширины — по самому длинному слову колонки:
      // «Verbrauchsartikel», дата, «ausgeblendet», шестизначная сумма (сторож —
      // export-pdf-widths.test.ts меряет по самим TTF).
      columns: ["Nr.", "Bezeichnung", "Kategorie", "Ort", "Kauf", "Preis netto / Einh.", "Menge", "Wert netto", "GWG", "Inventur"],
      numeric: [false, false, false, false, false, true, true, true, false, false],
      widths: ["8.5%", "12.5%", "14.5%", "11%", "9.5%", "8.5%", "11.5%", "9.5%", "5%", "9.5%"],
    };
  }
  return {
    columns: [
      "Inventarnummer", "Bezeichnung", "Hersteller / Modell", "Seriennummer", "Kategorie", "Ort", "Kaufdatum",
      "Preis netto je Einheit", "Menge", "Einheit", "Wert netto", "Lieferant", "Rechnung", "GWG-Hinweis", "Letzte Inventur",
    ],
    numeric: [false, false, false, false, false, false, false, true, true, false, true, false, false, false, false],
  };
}

function itemRow(r: ExportRow, o: ExportDocOptions): TableCell[] {
  const gwg = r.gwg ? GWG_TEXT[r.gwg] : "";
  const place = r.placeLabel;
  const purchased = r.purchased_on ? fileDate(r.purchased_on) : "";
  const counted = r.lastCountedOn ? fileDate(r.lastCountedOn) : "";
  if (o.compact) {
    return [
      r.inventory_number,
      join([r.name, join([r.manufacturer, r.model], " "), r.serial_number ? `S/N ${r.serial_number}` : ""], " · "),
      o.labels.category(r.category),
      place,
      purchased,
      money(r.unit_cost_net),
      r.quantity == null
        ? { n: null, text: HIDDEN, fmt: "decimal" }
        : { n: r.quantity, text: `${qtyText(r.quantity)} ${o.labels.unit(r.unit)}`, fmt: "decimal" },
      money(r.valueNet),
      gwg,
      counted,
    ];
  }
  return [
    r.inventory_number,
    r.name,
    join([r.manufacturer, r.model], " "),
    r.serial_number ?? "",
    o.labels.category(r.category),
    place,
    purchased,
    money(r.unit_cost_net),
    qty(r.quantity),
    o.labels.unit(r.unit),
    money(r.valueNet),
    r.supplier ?? "",
    r.invoice_number ?? "",
    gwg,
    counted,
  ];
}

/** Строка «Summe»: подпись в первой клетке, сумма — под колонкой «Wert netto». */
function sumRow(width: number, valueCol: number, label: string, totals: SectionTotals): TableCell[] {
  // Пробел, а не null: пустая клетка печатается в PDF чёрточкой «—», а строка итога
  // должна читаться чисто.
  const row: TableCell[] = Array.from({ length: width }, () => " ");
  row[0] = label;
  row[valueCol] = money(totals.valueNet);
  return row;
}

function totalsNote(totals: SectionTotals, extra = ""): ReportBlock {
  const parts = [`${totals.rows} Pos.`, `Wert netto ${moneyText(totals.valueNet)}`];
  if (totals.withoutPrice > 0) parts.push(`${totals.withoutPrice} ohne Preis (nicht in der Summe)`);
  return { kind: "note", text: `${parts.join(" · ")}${extra}` };
}

function itemSection(
  id: string,
  title: string,
  rows: ExportRow[],
  totals: SectionTotals,
  o: ExportDocOptions,
  emptyText: string,
): ReportSection {
  const blocks: ReportBlock[] = [];
  if (!rows.length) {
    blocks.push({ kind: "empty", reason: "none_in_period", text: emptyText });
  } else {
    const cols = itemColumns(o.compact);
    const valueCol = o.compact ? 7 : 10;
    const table: TableBlock = {
      kind: "table",
      columns: cols.columns,
      numeric: cols.numeric,
      ...(cols.widths ? { colWidths: cols.widths } : {}),
      rows: [...rows.map((r) => itemRow(r, o)), sumRow(cols.columns.length, valueCol, "Summe", totals)],
    };
    blocks.push(table, totalsNote(totals));
  }
  return { id, title, internal: false, personal: false, blocks };
}

function disposedSection(s: ExportSections, o: ExportDocOptions): ReportSection {
  // Короткий заголовок: имя листа Excel не длиннее 31 знака, год в нём терять нельзя.
  const title = `Ausgemustert ${s.header.fiscalYear}`;
  const scope: ReportBlock = {
    kind: "note",
    text: `Ausmusterungen im Geschäftsjahr ${s.header.fiscalYear} (01.01.–31.12.${s.header.fiscalYear}).`,
  };
  const rows = s.disposed;
  if (!rows.length) {
    return {
      id: "disposed",
      title,
      internal: false,
      personal: false,
      blocks: [scope, { kind: "empty", reason: "none_in_period", text: "Keine Ausmusterungen in diesem Geschäftsjahr." }],
    };
  }
  const columns = o.compact
    ? ["Nr.", "Bezeichnung", "Kategorie", "Ort", "Ausmusterung", "Grund", "Wert netto", "Erlös netto"]
    : [
        "Inventarnummer", "Bezeichnung", "Hersteller / Modell", "Seriennummer", "Kategorie", "Ort", "Kaufdatum",
        "Preis netto je Einheit", "Menge", "Einheit", "Wert netto", "Ausmusterung am", "Grund", "Erlös netto",
      ];
  const numeric = o.compact
    ? [false, false, false, false, false, false, true, true]
    : [false, false, false, false, false, false, false, true, true, false, true, false, false, true];
  const body = rows.map((r): TableCell[] => {
    const date = r.disposed_on ? fileDate(r.disposed_on) : "";
    const reason = r.disposal_reason ? o.labels.reason(r.disposal_reason) : "";
    const place = r.placeLabel;
    if (o.compact) {
      return [
        r.inventory_number,
        join([r.name, join([r.manufacturer, r.model], " "), r.serial_number ? `S/N ${r.serial_number}` : ""], " · "),
        o.labels.category(r.category),
        place,
        date,
        reason,
        money(r.valueNet),
        money(r.disposal_proceeds_net),
      ];
    }
    return [
      r.inventory_number,
      r.name,
      join([r.manufacturer, r.model], " "),
      r.serial_number ?? "",
      o.labels.category(r.category),
      place,
      r.purchased_on ? fileDate(r.purchased_on) : "",
      money(r.unit_cost_net),
      qty(r.quantity),
      o.labels.unit(r.unit),
      money(r.valueNet),
      date,
      reason,
      money(r.disposal_proceeds_net),
    ];
  });
  const valueCol = o.compact ? 6 : 10;
  const proceedsCol = o.compact ? 7 : 13;
  const sum = sumRow(columns.length, valueCol, "Summe", s.totals.disposed);
  sum[proceedsCol] = money(s.totals.disposed.proceedsNet);
  return {
    id: "disposed",
    title,
    internal: false,
    personal: false,
    blocks: [
      scope,
      { kind: "table", columns, numeric, ...(o.compact ? { colWidths: ["9%", "16%", "14.5%", "12%", "12%", "16.5%", "10%", "10%"] } : {}), rows: [...body, sum] },
      totalsNote(s.totals.disposed, ` · Erlös netto ${moneyText(s.totals.disposed.proceedsNet)}`),
    ],
  };
}

export function buildInventoryDocument(s: ExportSections, o: ExportDocOptions): ReportDocument {
  const h = s.header;
  const stand = fileDate(o.today);
  const incomplete = !h.complete;

  // Места-локации фирмы (и общие места): какие вошли, к каким доступа нет.
  const locationRows: TableCell[][] = h.locations.map((l) => [
    l.kind === "shared" ? SHARED_PLACES : l.label,
    l.included ? "einbezogen" : NOT_INCLUDED,
    l.included ? countStatusText(l.countStatus, l.countedOn) : "—",
  ]);
  const sites = h.locations.filter((l) => l.kind === "location");
  const sitesIn = sites.filter((l) => l.included);
  const locationBlocks: ReportBlock[] = [];
  if (incomplete) {
    locationBlocks.push({
      kind: "note",
      text: `ACHTUNG: Das Verzeichnis ist unvollständig — ${h.excluded.length} Standort(e) ohne Zugriff sind nicht enthalten.`,
    });
  } else {
    locationBlocks.push({ kind: "note", text: "Alle Standorte der Firma sind enthalten." });
  }
  if (h.quantityHidden) {
    locationBlocks.push({
      kind: "note",
      text: "Bestand während laufender Blind-Inventur ausgeblendet: Menge und Wert der betroffenen Verbrauchsmaterialien fehlen und sind in den Summen nicht enthalten.",
    });
  }
  if (locationRows.length) {
    locationBlocks.push({ kind: "table", columns: ["Standort", "Aufnahme", "Inventurstand"], rows: locationRows });
  }

  const sections: ReportSection[] = [
    { id: "locations", title: "Standorte und Vollständigkeit", internal: false, personal: false, blocks: locationBlocks },
    itemSection("active", "Aktive Gegenstände", s.active, s.totals.active, o, "Keine aktiven Gegenstände."),
    itemSection("missing", "Vermisst", s.missing, s.totals.missing, o, "Keine vermissten Gegenstände."),
    disposedSection(s, o),
    {
      id: "notes",
      title: "Hinweise",
      internal: false,
      personal: false,
      blocks: [
        { kind: "note", text: "Preise: Anschaffungspreis netto je Einheit; Wert = Preis × Menge. Gegenstände ohne Preis sind in den Summen nicht enthalten." },
        { kind: "note", text: "Die GWG-Spalte (bis 250 € / bis 800 € / über 800 €) ist nur ein Hinweis zur Einordnung bei Einzelstücken und ersetzt keine steuerliche Beurteilung." },
        { kind: "note", text: "Ort: Standort und Raum bzw. gemeinsamer Ort der Firma. Letzte Inventur: Stichtag der letzten abgeschlossenen Inventur, in der der Gegenstand gezählt wurde." },
        ...(o.compact
          ? [{ kind: "note" as const, text: "Lieferant und Rechnungsnummer sowie Hersteller, Modell und Seriennummer in eigenen Spalten: siehe Excel-Datei." }]
          : []),
        { kind: "note", text: "Stand: Zustand am Tag der Ausgabe, nicht zum Bilanzstichtag." },
      ],
    },
  ];

  const tile = (label: string, t: SectionTotals) => ({
    label,
    value: moneyText(t.valueNet),
    note: `${t.rows} Pos.${t.withoutPrice ? ` · ${t.withoutPrice} ohne Preis` : ""}`,
  });

  return {
    locale: "de",
    title: "Inventarverzeichnis",
    subject: `Geschäftsjahr ${h.fiscalYear}`,
    subjectShort: `Inventar ${h.fiscalYear}`,
    period: `Stand: ${stand}`,
    generatedAt: `Erstellt am ${stand}`,
    company: o.company,
    summary: {
      tiles: [
        { ...tile("Aktive Gegenstände", s.totals.active) },
        { ...tile("Vermisst", s.totals.missing), ...(s.totals.missing.rows ? { tone: "alert" as const } : {}) },
        {
          label: `Ausgemustert ${h.fiscalYear}`,
          value: moneyText(s.totals.disposed.valueNet),
          note: `${s.totals.disposed.rows} Pos. · Erlös ${moneyText(s.totals.disposed.proceedsNet)}`,
        },
      ],
      facts: [
        { label: "Firma", value: o.company },
        { label: "Geschäftsjahr", value: String(h.fiscalYear) },
        { label: "Stand", value: stand },
        {
          label: "Standorte",
          value: incomplete
            ? `${sitesIn.length} von ${sites.length} enthalten (unvollständig)`
            : `alle ${sites.length} enthalten`,
        },
      ],
      factsAsOf: `Stand: ${stand}`,
    },
    summaryTitle: "Überblick",
    factsTitle: "Verzeichnis",
    contentsTitle: "Inhalt",
    internalMark: "intern",
    internalShort: "intern",
    timelineColumns: ["Datum", "Art", "Beschreibung"],
    photoUnavailable: "Bild nicht verfügbar",
    pageLabel: "Seite {n} von {total}",
    footerNote: "KEPwise · Inventarverzeichnis — Auszug zur Weitergabe an den Steuerberater, keine Bilanz",
    sections,
  };
}
