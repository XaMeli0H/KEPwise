// src/lib/fuel-audit/providers/hoyer-invoice-doc.ts — строки текста → документ.
//
// Чистая функция: на входе координаты из текстового слоя, на выходе структура
// счёта. Никакого PDF здесь больше нет, поэтому всё покрывается тестами без
// файлов — кроме опоры, которая читается один раз в тесте.
//
// Колонки КАЛИБРУЮТСЯ ПО ШАПКЕ, а не зашиты: числа в счёте выровнены по
// правому краю, их X плавает на несколько единиц в зависимости от количества
// цифр, а в строке переноса стоит левее. Поэтому ячейка относится к той
// колонке, чей центр к ней ближе, в пределах допуска.
import { parseDe } from "../money";
import type { TextPage } from "./hoyer-invoice-text";

export const HOYER_INVOICE_HEADERS = [
  "Datum", "Zeit", "Tankstelle", "Bezeichnung", "Menge",
  "EP-netto", "EP-brutto", "Mwst", "Netto", "Brutto",
] as const;

export type InvoiceRow = {
  page: number; card: string; date: string; time: string;
  stationRaw: string; productRaw: string; unitRaw: string;
  liters: bigint; netPrice: bigint; grossPrice: bigint | null;
  vatRate: bigint; net: bigint; gross: bigint;
};
export type InvoiceFee = {
  page: number; card: string; labelRaw: string;
  net: bigint; gross: bigint; vatRate: bigint;
};
export type InvoiceSubtotal = { productRaw: string; liters: bigint; net: bigint; gross: bigint };
export type InvoiceBlock = {
  page: number; card: string; rows: InvoiceRow[]; fees: InvoiceFee[];
  subtotals: InvoiceSubtotal[]; cardTotal: { net: bigint; gross: bigint } | null;
};
export type InvoiceCarry = { page: number; net: bigint; gross: bigint };
export type InvoiceGroup = { code: string; nameRaw: string; liters: bigint; net: bigint; gross: bigint };
export type InvoiceDoc = {
  invoiceNo: string; partnerNo: string; invoiceDate: string;
  docPeriodFrom: string; docPeriodTo: string;
  blocks: InvoiceBlock[]; carries: InvoiceCarry[]; groups: InvoiceGroup[];
  totals: { net: bigint | null; vat: bigint | null; gross: bigint | null };
  pages: number;
};

/** Шапка не та — читать нечем. Перечень колонок уходит человеку в отказ. */
export class InvoiceLayoutError extends Error {
  constructor(public readonly expected: string[], public readonly got: string[]) {
    super("invoice_layout");
    this.name = "InvoiceLayoutError";
  }
}
/** Storno и Gutschrift: отрицательных строк модель не держит (см. спек). */
export class CreditNoteError extends Error {
  constructor(public readonly kindRaw: string) {
    super("credit_note");
    this.name = "CreditNoteError";
  }
}

type Column = "date" | "time" | "station" | "product" | "menge" | "unit"
  | "epnet" | "epgross" | "vat" | "net" | "gross";

/** Порядок колонок в шапке → наши имена. «Menge» несёт ещё и единицу справа. */
const HEADER_TO_COLUMN: Record<string, Column> = {
  Datum: "date", Zeit: "time", Tankstelle: "station", Bezeichnung: "product",
  Menge: "menge", "EP-netto": "epnet", "EP-brutto": "epgross",
  Mwst: "vat", Netto: "net", Brutto: "gross",
};

/** «03.09.26» → «2026-09-03». Век у Hoyer двузначный, всегда 20xx. */
function dateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(raw);
  return m ? `20${m[3]}-${m[2]}-${m[1]}` : null;
}
function fullDateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Ячейки строки, отнесённые к колонкам по калибровке шапки. */
function assign(cells: { x: number; s: string }[], anchors: Map<Column, number>): Map<Column, string[]> {
  const out = new Map<Column, string[]>();
  for (const cell of cells) {
    let best: Column | null = null;
    let bestDist = Infinity;
    for (const [col, x] of anchors) {
      const d = Math.abs(cell.x - x);
      if (d < bestDist) { bestDist = d; best = col; }
    }
    // Допуск 26 единиц: шире — это чужая колонка (шаг между соседними ≥ 27).
    if (best && bestDist <= 26) {
      const list = out.get(best) ?? [];
      list.push(cell.s);
      out.set(best, list);
    }
  }
  return out;
}

export function buildInvoiceDoc(pages: TextPage[]): InvoiceDoc {
  const flat = pages.flatMap((p) => p.rows.flatMap((r) => r.cells.map((c) => c.s)));
  const head = flat.join(" ");

  const credit = /\b(Stornorechnung|Storno|Gutschrift|Korrekturrechnung)\b/i.exec(head);
  if (credit) throw new CreditNoteError(credit[1]);

  const invoiceNo = /Rechnungs-Nr\.\s*(\S+)/.exec(head)?.[1] ?? "";
  const partnerNo = /Geschäftspartner-Nr\.\s*(\d+)/.exec(head)?.[1] ?? "";
  const invoiceDate = fullDateOf(/Rechnungsdatum\s*(\d{2}\.\d{2}\.\d{4})/.exec(head)?.[1] ?? "") ?? "";

  // ── Калибровка колонок по первой найденной шапке таблицы ───────────────────
  let anchors: Map<Column, number> | null = null;
  for (const page of pages) {
    for (const row of page.rows) {
      const names = row.cells.map((c) => c.s);
      if (names[0] !== "Datum") continue;
      const missing = HOYER_INVOICE_HEADERS.filter((h) => !names.includes(h));
      if (missing.length) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], names);
      const map = new Map<Column, number>();
      for (const cell of row.cells) {
        const col = HEADER_TO_COLUMN[cell.s];
        if (col) map.set(col, cell.x);
      }
      // Единица стоит сразу правее количества, своей колонки в шапке у неё нет.
      map.set("unit", (map.get("menge") ?? 0) + 21);
      anchors = map;
      break;
    }
    if (anchors) break;
  }
  if (!anchors) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], []);

  const blocks: InvoiceBlock[] = [];
  const carries: InvoiceCarry[] = [];
  const groups: InvoiceGroup[] = [];
  const totals: InvoiceDoc["totals"] = { net: null, vat: null, gross: null };
  let block: InvoiceBlock | null = null;
  let inGroups = false;

  for (const page of pages) {
    for (const row of page.rows) {
      const lead = row.cells[0]?.s ?? "";
      const cols = assign(row.cells, anchors);
      const one = (c: Column) => cols.get(c)?.[0] ?? "";

      if (/^Warengruppensummen$/i.test(lead.replace(/\s+/g, ""))) { inGroups = true; continue; }

      const cardStart = /^Karte:\s*(\S+)/.exec(lead);
      if (cardStart) {
        block = { page: page.page, card: cardStart[1], rows: [], fees: [], subtotals: [], cardTotal: null };
        blocks.push(block);
        continue;
      }

      const asDate = dateOf(lead);
      if (asDate && block) {
        const liters = parseDe(one("menge"));
        const netPrice = parseDe(one("epnet"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        const vatRate = parseDe(one("vat"));
        if (net === null || gross === null || vatRate === null) continue;
        if (liters === null || netPrice === null) {
          // Сбор (Servicegebühr, Kartengebühr, Maut): без литров и без цены.
          block.fees.push({ page: page.page, card: block.card, labelRaw: one("station") || one("product"), net, gross, vatRate });
          continue;
        }
        block.rows.push({
          page: page.page, card: block.card, date: asDate, time: one("time"),
          stationRaw: one("station"), productRaw: one("product"), unitRaw: one("unit"),
          liters, netPrice, grossPrice: parseDe(one("epgross")), vatRate, net, gross,
        });
        continue;
      }

      if (/^Zw\.-Summe/.test(lead) && block) {
        const liters = parseDe(one("menge"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (liters !== null && net !== null && gross !== null) {
          block.subtotals.push({ productRaw: one("product"), liters, net, gross });
        }
        continue;
      }

      if (/^Summe$/.test(lead) && block) {
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null) block.cardTotal = { net, gross };
        continue;
      }

      if (/^Übertrag$/.test(lead)) {
        // Колонка налога в переносе ОБРЕЗАНА вёрсткой («1.102,6»), её не берём.
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null) carries.push({ page: page.page, net, gross });
        continue;
      }

      if (/^Warenwert/.test(lead)) {
        totals.net = parseDe(row.cells[1]?.s ?? "");
        continue;
      }
      if (/^Umsatzsteuer/.test(lead)) {
        const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
        totals.vat = nums.length ? nums[nums.length - 1] : null;
        continue;
      }
      if (/^Rechnungsbetrag/.test(lead)) {
        totals.gross = parseDe(row.cells[1]?.s ?? "");
        continue;
      }

      if (inGroups && /^\d+$/.test(lead)) {
        const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
        const nameRaw = row.cells[1]?.s ?? "";
        // Первое число — код группы, дальше литры, нетто, брутто.
        if (nums.length >= 4) {
          groups.push({ code: lead, nameRaw, liters: nums[1], net: nums[2], gross: nums[3] });
        }
      }
    }
  }

  const dates = blocks.flatMap((b) => b.rows.map((r) => r.date)).sort();
  return {
    invoiceNo, partnerNo, invoiceDate,
    docPeriodFrom: dates[0] ?? "", docPeriodTo: dates[dates.length - 1] ?? "",
    blocks, carries, groups, totals, pages: pages.length,
  };
}
