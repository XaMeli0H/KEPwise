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

/** Правая колонка шапки GLS, попадающая между строками адресата. */
const LETTERHEAD =
  /^(General Logistics Systems|Germany GmbH|Gls-pakete|Schadencenter|GLS Germany Straße|36286 Neuenstein|Ihr Ansprechpartner|Telefon|Telefax|\S+@\S+$)/;

const NUM = String.raw`\d+(?:\.\d{3})*,\d{2}`;

/** DD.MM.YYYY -> YYYY-MM-DD; несуществующая дата — undefined. */
function isoDate(d: string): string | undefined {
  const day = Number(d.slice(0, 2));
  const month = Number(d.slice(3, 5));
  const year = Number(d.slice(6, 10));
  const t = new Date(Date.UTC(year, month - 1, day));
  if (t.getUTCFullYear() !== year || t.getUTCMonth() !== month - 1 || t.getUTCDate() !== day) return undefined;
  return `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;
}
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

  out.parcelNumber = find(lines, /Paketnummer:\s*(\d{11,12})(?!\d)/)?.[1];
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

  // Колонки «Auftragsdaten» разбираем независимо: одна нестандартная
  // не должна обнулять остальные.
  const order = find(lines, /^(\d{2}\.\d{2}\.\d{4})\s+(\S+)\s+(\S+)\s+Euro\s+DE\d+/);
  if (order) {
    out.aplDate = isoDate(order[1]);
    if (/^\d+(?:,\d+)?$/.test(order[2])) out.weightKg = money(order[2]);
    if (new RegExp(`^${NUM}$`).test(order[3])) out.amountEur = money(order[3]);
  }

  const withheld = find(lines, new RegExp(String.raw`^Euro\s+(${NUM})\s*$`));
  if (withheld) out.withheldEur = money(withheld[1]);
  if (out.amountEur !== undefined && out.withheldEur !== undefined) {
    out.amountMismatch = out.amountEur !== out.withheldEur;
  }

  // Крестик ровно в одном поле; в обоих или ни в одном — не угадываем.
  const isLost = lines.some((l) => /\[\s*X+\s*\]\s*in Verlust geraten/i.test(l));
  const isDamaged = lines.some((l) => /\[\s*X+\s*\]\s*beschädigt/i.test(l));
  if (isLost !== isDamaged) out.kind = isLost ? "lost" : "damaged";

  const letter = find(lines, /^Neuenstein,\s*(\d{2}\.\d{2}\.\d{4})/);
  if (letter) out.letterDate = isoDate(letter[1]);

  out.creditorNo = find(lines, /unter der Kreditorennummer\s+(\d+)/)?.[1];
  // В настоящем PDF код депо лежит отдельной строкой под подписью (сдвиг по y).
  out.depotCode =
    find(lines, /Durch das Depot auszufüllen:\s*(.+?)\s*$/)?.[1] ?? find(lines, /^(DE\s?\d{2,4})$/)?.[1];

  const from = lines.findIndex((l) => l.startsWith("General Logistics Systems Germany •"));
  const to = lines.findIndex((l) => /^Neuenstein,\s*\d{2}\.\d{2}\.\d{4}/.test(l));
  if (from >= 0 && to > from + 1) {
    // В настоящем PDF строки адресата перемежаются с правой колонкой (шапка
    // GLS и контакт), они же отличаются по x, которого у строк нет: убираем
    // известную шапку и обрываем блок на строке-стране.
    const block = lines
      .slice(from + 1, to)
      .map((l) => l.trim())
      .filter((l) => !LETTERHEAD.test(l));
    const end = block.findIndex((l) => /^Deutschland$/.test(l));
    const addr = end >= 0 ? block.slice(0, end + 1) : block;
    if (addr.length) out.addressee = addr.join(", ");
  }

  return out;
}
