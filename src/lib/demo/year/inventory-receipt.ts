// src/lib/demo/year/inventory-receipt.ts — правдоподобный документ покупки для демо: Rechnung / Kassenbon.
//
// Зачем: в карточке вещи «Инвентаря» и в закупке мастерской есть место под файл-основание (Beleg,
// § 147 AO). Реальных сканов у демо нет, а пустая ссылка выглядит как недоделка. Поэтому документ
// рисуем сами: поставщик, номер, дата, позиции, нетто/НДС/брутто — всё сходится до цента.
// Картинка (JPEG из SVG через sharp, как фото ДТП в seed-accident-case.ts): карточка принимает
// и PDF, и картинку, а PDF без шрифтов в функции Vercel не собрать. Поставщики вымышленные.
import sharp from "sharp";

export interface ReceiptLine {
  title: string;
  qty: number;
  unit?: string;
  /** Цена за единицу, нетто. */
  net: number;
}

export interface ReceiptSpec {
  supplier: string;
  supplierAddress: string;
  /** «Rechnung» (по умолчанию) или «Kassenbon» — у мелкой покупки в магазине. */
  kind?: "Rechnung" | "Kassenbon";
  number: string;
  /** Дата документа, YYYY-MM-DD. */
  date: string;
  lines: ReceiptLine[];
  vatRate?: number;
  /** Срок оплаты в днях; null — оплачено на месте. */
  payDays?: number | null;
  buyer?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const eur = (n: number) => `${n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const deDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Суммы документа: нетто, НДС, брутто — для JPEG и для записи в карточку, чтобы цифры совпали. */
export function receiptTotals(spec: Pick<ReceiptSpec, "lines" | "vatRate">) {
  const rate = spec.vatRate ?? 19;
  const net = round2(spec.lines.reduce((s, l) => s + round2(l.qty * l.net), 0));
  const vat = round2((net * rate) / 100);
  return { net, vat, gross: round2(net + vat), rate };
}

export async function receiptJpeg(spec: ReceiptSpec): Promise<Buffer> {
  const W = 840;
  const kind = spec.kind ?? "Rechnung";
  const buyer = spec.buyer ?? "KEPwise Kurier GmbH";
  const t = receiptTotals(spec);
  const rows = spec.lines.length;
  const H = Math.max(1000, 560 + rows * 46 + 330);
  const out: string[] = [];
  const text = (x: number, y: number, s: string, o: { size?: number; bold?: boolean; anchor?: string; fill?: string } = {}) =>
    out.push(
      `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${o.size ?? 20}" ` +
        `font-weight="${o.bold ? 700 : 400}" fill="${o.fill ?? "#1d2330"}" text-anchor="${o.anchor ?? "start"}">${esc(s)}</text>`,
    );
  const line = (y: number, x1 = 60, x2 = W - 60, w = 1) =>
    out.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#b9bec9" stroke-width="${w}"/>`);

  text(60, 92, spec.supplier, { size: 32, bold: true });
  text(60, 124, spec.supplierAddress, { size: 17, fill: "#5b6272" });
  text(W - 60, 92, kind.toUpperCase(), { size: 30, bold: true, anchor: "end", fill: "#2a3a63" });
  text(W - 60, 124, `Nr. ${spec.number}`, { size: 19, anchor: "end" });
  line(160, 60, W - 60, 2);

  text(60, 212, "Rechnungsempfänger", { size: 15, fill: "#7a8191" });
  text(60, 240, buyer, { size: 20, bold: true });
  text(60, 266, "Gewerbepark Süd 7 · 12529 Schönefeld", { size: 18 });
  text(W - 60, 212, "Datum", { size: 15, anchor: "end", fill: "#7a8191" });
  text(W - 60, 240, deDate(spec.date), { size: 20, bold: true, anchor: "end" });
  if (kind === "Rechnung") {
    text(W - 60, 266, spec.payDays == null ? "bezahlt per Lastschrift" : `zahlbar innerhalb ${spec.payDays} Tagen`, { size: 17, anchor: "end", fill: "#5b6272" });
  } else {
    text(W - 60, 266, "bezahlt: EC-Karte", { size: 17, anchor: "end", fill: "#5b6272" });
  }

  let y = 330;
  out.push(`<rect x="60" y="${y - 28}" width="${W - 120}" height="40" fill="#eef0f5"/>`);
  text(72, y, "Pos.", { size: 16, bold: true });
  text(130, y, "Bezeichnung", { size: 16, bold: true });
  text(520, y, "Menge", { size: 16, bold: true, anchor: "end" });
  text(630, y, "Einzel (netto)", { size: 16, bold: true, anchor: "end" });
  text(W - 72, y, "Summe", { size: 16, bold: true, anchor: "end" });
  y += 46;
  spec.lines.forEach((l, i) => {
    text(72, y, String(i + 1), { size: 18 });
    text(130, y, l.title.length > 38 ? `${l.title.slice(0, 37)}…` : l.title, { size: 18 });
    text(520, y, `${l.qty} ${l.unit ?? "Stk."}`, { size: 18, anchor: "end" });
    text(630, y, eur(l.net), { size: 18, anchor: "end" });
    text(W - 72, y, eur(round2(l.qty * l.net)), { size: 18, anchor: "end" });
    line(y + 16, 60, W - 60, 1);
    y += 46;
  });

  y += 24;
  const tot = (label: string, v: string, bold = false) => {
    text(W - 250, y, label, { size: bold ? 22 : 18, bold, anchor: "end" });
    text(W - 72, y, v, { size: bold ? 22 : 18, bold, anchor: "end" });
    y += bold ? 0 : 34;
  };
  tot("Nettobetrag", eur(t.net));
  tot(`zzgl. ${t.rate} % USt.`, eur(t.vat));
  line(y - 12, W - 400, W - 60, 2);
  y += 14;
  tot("Gesamtbetrag", eur(t.gross), true);

  y += 70;
  text(60, y, kind === "Rechnung" ? "Vielen Dank für Ihren Auftrag." : "Vielen Dank für Ihren Einkauf!", { size: 17, fill: "#5b6272" });
  text(60, y + 28, `USt-IdNr. DE 3${String(10000000 + ((spec.number.length * 7919 + Math.round(t.gross * 100)) % 89999999)).slice(0, 8)}`, { size: 15, fill: "#7a8191" });

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="#e9ebef"/><rect x="20" y="20" width="${W - 40}" height="${H - 40}" fill="#ffffff" rx="3"/>` +
    out.join("") +
    `</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 78 }).toBuffer();
}
