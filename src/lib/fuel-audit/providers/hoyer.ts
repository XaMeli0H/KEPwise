// src/lib/fuel-audit/providers/hoyer.ts — выписка Hoyer (Umsatzliste .xlsx), 8 колонок.
// Формат фиксированный, поэтому парсер детерминированный: неизвестный заголовок —
// отказ с перечнем ожидаемых колонок, ИИ-мастер импорта не задействован.
import ExcelJS from "exceljs";
import { normalizeProduct, parseLocalDateTime, roundCents } from "../normalize";
import type { FuelProduct } from "@/types/database";

export const HOYER_HEADERS = [
  "Kundennr.",
  "Kartennr.",
  "Datum",
  "Menge",
  "Warenbezeichnung",
  "Betrag (gem. Säulenpreis)",
  "Kennzeichen",
  "Station",
] as const;

export type ParsedRow = {
  row: number;
  cardNumber: string;
  cardLabel: string;
  occurredLocal: string;
  liters: number;
  product: FuelProduct;
  productRaw: string;
  pumpAmountGross: number;
  stationRaw: string;
};
export type ParsedStatement = {
  provider: "hoyer";
  customerNo: string;
  rows: ParsedRow[];
  errors: { row: number; message: string }[];
};

export class StatementFormatError extends Error {
  constructor(
    public readonly expected: string[],
    public readonly got: string[],
  ) {
    super("statement_format");
    this.name = "StatementFormatError";
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function cell(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) {
    // exceljs хранит дату-время ячейки как Date, чьи UTC-компоненты — это wall-clock
    // (локальные) часы, записанные в файле, а не настоящий момент в UTC. Форматируем
    // обратно в «dd.mm.yyyy HH:MM» через UTC-геттеры, чтобы parseLocalDateTime разобрал
    // её так же, как текстовую ячейку.
    return `${pad2(v.getUTCDate())}.${pad2(v.getUTCMonth() + 1)}.${v.getUTCFullYear()} ${pad2(v.getUTCHours())}:${pad2(v.getUTCMinutes())}`;
  }
  if (typeof v === "object") {
    if ("result" in v && v.result != null) return String(v.result);
    if ("text" in v) return String(v.text);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
  }
  return String(v).trim();
}

export async function parseHoyerXlsx(buffer: ArrayBuffer | Buffer): Promise<ParsedStatement> {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const wb = new ExcelJS.Workbook();
  // @types/node Buffer generic differs from exceljs's expected Buffer; cast to its param type
  // (same pattern as src/lib/import/extract.ts).
  await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const ws = wb.worksheets[0];
  if (!ws) throw new StatementFormatError([...HOYER_HEADERS], []);
  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(cell);
  if (HOYER_HEADERS.some((h, i) => header[i] !== h)) throw new StatementFormatError([...HOYER_HEADERS], header);

  const rows: ParsedRow[] = [];
  const errors: { row: number; message: string }[] = [];
  let customerNo = "";
  ws.eachRow((r, i) => {
    if (i === 1) return;
    const v = (r.values as ExcelJS.CellValue[]).slice(1).map(cell);
    if (v.every((x) => x === "")) return;
    customerNo ||= v[0];
    const occurredLocal = parseLocalDateTime(v[2]);
    const liters = roundCents(v[3]);
    const gross = roundCents(v[5]);
    if (!occurredLocal) return void errors.push({ row: i, message: "bad_date" });
    if (liters == null || liters <= 0) return void errors.push({ row: i, message: "bad_liters" });
    if (gross == null) return void errors.push({ row: i, message: "bad_amount" });
    if (!v[1]) return void errors.push({ row: i, message: "bad_card" });
    rows.push({
      row: i,
      cardNumber: v[1],
      cardLabel: v[6],
      occurredLocal,
      liters,
      product: normalizeProduct(v[4]),
      productRaw: v[4],
      pumpAmountGross: gross,
      stationRaw: v[7],
    });
  });
  return { provider: "hoyer", customerNo, rows, errors };
}

/** «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau» → части. (AP) — партнёрская станция. */
export function splitStation(raw: string): { name: string; address: string; postalCode: string; city: string; isPartner: boolean } {
  const isPartner = /\(AP\)/i.test(raw);
  const m = raw.match(/^(.*?)\s+-\s+(.*?),\s*(\d{5})\s+(.+)$/);
  if (!m) return { name: raw.trim(), address: "", postalCode: "", city: "", isPartner };
  return { name: m[1].trim(), address: m[2].trim(), postalCode: m[3], city: m[4].trim(), isPartner };
}
