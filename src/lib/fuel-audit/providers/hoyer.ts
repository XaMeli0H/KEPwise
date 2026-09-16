// src/lib/fuel-audit/providers/hoyer.ts — выписка Hoyer (Umsatzliste .xlsx), 8 колонок.
// Формат фиксированный, поэтому парсер детерминированный: неизвестный заголовок —
// отказ с перечнем ожидаемых колонок, ИИ-мастер импорта не задействован.
import ExcelJS from "exceljs";
import { normalizeProduct, parseLocalDateTime, roundCents } from "../normalize";
import { parseAmountText } from "../validate";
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

/**
 * Menge и Betrag из ячейки.
 *
 * Числовая ячейка — как была, `roundCents`: «100.005» там дробь до тысячных, и никакой
 * догадки не нужно.
 *
 * Текстовая: сначала тот же `roundCents` (одна десятичная точка или запятая — «46,345» на
 * колонке это 46,345 л, а не 46 345 л), и только если он не смог — общий разбор сумм
 * приложения `parseAmountText`. Он и добирает немецкий разрядный вид «1.234,56», который
 * `roundCents` отвергал: строка молча уезжала в ошибки, а её литры и евро выпадали из итогов
 * и из сверки со счётом — ровно там, где экран должен ловить чужую ошибку.
 *
 * Порядок именно такой: у `parseAmountText` группа из трёх цифр — разряды («1.234» → 1234),
 * и для суммы счёта это верно, а для Menge с тремя знаками после точки — нет.
 */
function amountCell(v: ExcelJS.CellValue): number | null {
  if (typeof v === "number") return roundCents(v);
  if (v && typeof v === "object" && !(v instanceof Date) && "result" in v && typeof v.result === "number") {
    return roundCents(v.result);
  }
  const text = cell(v);
  if (text === "") return null;
  // «1.234», «1.234.567» — целое с разрядными точками и без дробной части. roundCents
  // прочитал бы его как 1,23 € — молчаливая ошибка в тысячу раз ровно в той сумме, ради
  // сверки которой экран и сделан. Дробной запятой здесь нет, поэтому разряды однозначны.
  if (DOT_GROUPED_INTEGER.test(text)) return parseAmountText(text);
  return roundCents(text) ?? parseAmountText(text);
}

/**
 * Целое с разрядными точками: «1.234», «1.234.567». Немецкий экспорт Hoyer пишет дробь
 * запятой, поэтому точка перед тремя цифрами — разряд, а не десятые. Обратная сторона
 * решения: текстовое «46.345» теперь читается как 46 345, а не как 46,345 — количество с
 * тремя знаками портал отдаёт числом или через запятую («46,345»).
 */
const DOT_GROUPED_INTEGER = /^\d{1,3}(?:\.\d{3})+$/;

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
    // Сырые ячейки держим рядом со строковыми: сумма разбирается по типу ячейки,
    // а не по её тексту (см. amountCell).
    const raw = (r.values as ExcelJS.CellValue[]).slice(1);
    const v = raw.map(cell);
    if (v.every((x) => x === "")) return;
    customerNo ||= v[0];
    const occurredLocal = parseLocalDateTime(v[2]);
    const liters = amountCell(raw[3]);
    const gross = amountCell(raw[5]);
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
