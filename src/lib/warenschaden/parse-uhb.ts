// Разбор письма GLS «Haftungsanerkenntnis» (UHB) из текстового слоя PDF — по
// шаблону, без ИИ. Не зависит от порядка строк: каждое поле берётся по своей
// метке из всего массива (pdfjs отдаёт «Auftragsdaten» раньше шапки).
import type { WarenschadenKind } from "@/types/database";

export type UhbExtraction = {
  parcelNumber?: string;
  glsClaimNo?: string;
  deliveryAddress?: string;
  invoiceNote?: string;
  aplDate?: string;
  weightKg?: number;
  amountEur?: number;
  withheldEur?: number;
  amountMismatch: boolean;
  kind?: WarenschadenKind;
  letterDate?: string;
  addressee?: string;
  creditorNo?: string;
  depotCode?: string;
};

const NUM = String.raw`\d+(?:\.\d{3})*,\d{2}`;

const isoDate = (d: string) => `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;
const money = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

/** Первое совпадение по всем строкам. */
function find(lines: string[], re: RegExp): RegExpMatchArray | undefined {
  for (const l of lines) {
    const m = l.match(re);
    if (m) return m;
  }
  return undefined;
}

export function isUhbText(lines: string[]): boolean {
  const has = (w: string) => lines.some((l) => l.includes(w));
  return has("Haftungsanerkenntnis") && has("Erfassungsnummer");
}

export function parseUhbText(lines: string[]): UhbExtraction {
  const out: UhbExtraction = { amountMismatch: false };

  out.parcelNumber = find(lines, /Paketnummer:\s*(\d{11,12})/)?.[1];
  out.glsClaimNo = find(lines, /Erfassungsnummer:\s*(DE\d+)/)?.[1];

  // «Zustelladresse: улица» + строка с индексом — рядом, но по какую сторону
  // зависит от порядка строк; индекс города узнаём по пяти цифрам в начале.
  const addrIdx = lines.findIndex((l) => /Zustelladresse:/.test(l));
  if (addrIdx >= 0) {
    const street = lines[addrIdx].replace(/^.*Zustelladresse:\s*/, "").trim();
    const isCity = (l?: string) => !!l && /^\d{5}\s+\S/.test(l.trim());
    const city = isCity(lines[addrIdx + 1]) ? lines[addrIdx + 1] : isCity(lines[addrIdx - 1]) ? lines[addrIdx - 1] : undefined;
    out.deliveryAddress = [street, city?.trim()].filter(Boolean).join(", ") || undefined;
  }

  const inv = find(lines, /Rechnungs-Nr\.:\s*(.*)$/);
  if (inv) out.invoiceNote = inv[1].replace(/\s*\bvom\b(\s+\d{2}\.\d{2}\.\d{4})?\s*$/, "").trim();

  const order = find(lines, new RegExp(String.raw`^(\d{2}\.\d{2}\.\d{4})\s+(${NUM})\s+(${NUM})\s+Euro\s+DE\d+`));
  if (order) {
    out.aplDate = isoDate(order[1]);
    out.weightKg = money(order[2]);
    out.amountEur = money(order[3]);
  }

  const withheld = find(lines, new RegExp(String.raw`^Euro\s+(${NUM})\s*$`));
  if (withheld) out.withheldEur = money(withheld[1]);
  if (out.amountEur !== undefined && out.withheldEur !== undefined) {
    out.amountMismatch = out.amountEur !== out.withheldEur;
  }

  if (lines.some((l) => /\[\s*X+\s*\]\s*in Verlust geraten/i.test(l))) out.kind = "lost";
  else if (lines.some((l) => /\[\s*X+\s*\]\s*beschädigt/i.test(l))) out.kind = "damaged";

  const letter = find(lines, /^Neuenstein,\s*(\d{2}\.\d{2}\.\d{4})/);
  if (letter) out.letterDate = isoDate(letter[1]);

  out.creditorNo = find(lines, /unter der Kreditorennummer\s+(\d+)/)?.[1];
  out.depotCode = find(lines, /Durch das Depot auszufüllen:\s*(.+?)\s*$/)?.[1];

  const from = lines.findIndex((l) => l.startsWith("General Logistics Systems Germany •"));
  const to = lines.findIndex((l) => /^Neuenstein,\s*\d{2}\.\d{2}\.\d{4}/.test(l));
  if (from >= 0 && to > from + 1) out.addressee = lines.slice(from + 1, to).map((l) => l.trim()).join(", ");

  return out;
}
