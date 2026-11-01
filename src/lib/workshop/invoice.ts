// Разбор счёта поставщика для закупки (спек 2026-11-01-workshop-invoice-ai-design).
//
// Чистое ядро, без React и без ИИ: нормализация ответа модели, сопоставление строк счёта
// с позициями склада, пересчёт нетто↔брутто, проверка строки и сверка сумм. Всё покрыто
// тестами (invoice.test.ts) — UI и серверное действие стоят на этом, а не наоборот.
//
// Решения, зафиксированные в спеке и НЕ зависящие от утренних вопросов владельца:
//   • цены склада — нетто (как `receipt-extras`), брутто только показываем (19 %);
//   • «к существующей» по умолчанию ТОЛЬКО при точном артикуле — иначе ложное слияние
//     (5W30 → 5W40) хуже дубликата; совпадение по имени — предложение, его подтверждают;
//   • единицы склада три (`pcs/set/liter`); чужая единица счёта не превращается молча в
//     `pcs`, а поднимает флаг расхождения — человек видит предупреждение.
import { RECEIPT_VAT_PERCENT } from "@/components/workshop/receipt-extras";
import type { WorkshopItemCategory, WorkshopItemUnit } from "@/types/database";
import { WORKSHOP_ITEM_CATEGORIES, WORKSHOP_ITEM_UNITS } from "@/types/database";

/** Строка счёта, как её отдаёт модель (до нормализации — любые типы). */
export interface InvoiceLineRaw {
  description?: unknown;
  part_number?: unknown;
  quantity?: unknown;
  unit?: unknown;
  unit_price?: unknown;
  line_total?: unknown;
  is_goods?: unknown;
  category_guess?: unknown;
}

/** Ответ модели целиком (до нормализации). */
export interface ParsedInvoiceRaw {
  supplier?: unknown;
  invoice_number?: unknown;
  invoice_date?: unknown;
  currency?: unknown;
  prices_are_gross?: unknown;
  totals?: { net?: unknown; vat?: unknown; gross?: unknown } | null;
  lines?: unknown;
}

/** Нормализованная строка: цена ВСЕГДА нетто (брутто-счёт пересчитан), единица — из трёх складских. */
export interface ParsedLine {
  description: string;
  partNumber: string;
  quantity: number | null;
  /** Единица, приведённая к складской. */
  unit: WorkshopItemUnit;
  /** Единица из счёта не из трёх складских (`kg`, `Paar`…) — показать предупреждение, не прятать. */
  unitMismatch: boolean;
  /** Цена за единицу, нетто. null — в счёте цены нет (уйдёт «цена неизвестна», как 279). */
  unitPriceNet: number | null;
  lineTotalNet: number | null;
  /** Товар ли это (false — Versand, Pfand, Arbeitszeit, Gutschrift, Rabatt, Skonto): по умолчанию не берём. */
  isGoods: boolean;
  categoryGuess: WorkshopItemCategory;
}

export interface ParsedInvoice {
  supplier: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  currency: string;
  /** Цены в исходном счёте были брутто (пересчитаны в нетто при нормализации). */
  pricesWereGross: boolean;
  totals: { net: number | null; vat: number | null; gross: number | null };
  lines: ParsedLine[];
}

/** Позиция склада для сопоставления (минимум полей). */
export interface MatchItem {
  id: string;
  name: string;
  partNumber: string;
  unit: WorkshopItemUnit;
  archivedAt: string | null;
}

export type LineMatch =
  | { mode: "existing"; itemId: string }
  | { mode: "new"; suggestionId: string | null };

const UMLAUT: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** Артикул для сверки: нижний регистр, только буквы и цифры (дефисы, пробелы, точки — прочь). */
export function normalizePartNumber(s: string): string {
  return s.toLowerCase().replace(/[äöüß]/g, (c) => UMLAUT[c] ?? c).replace(/[^a-z0-9]/g, "");
}

/** Токены имени для сверки: умлауты раскрыты, знаки убраны, слова длиннее одного символа. */
export function nameTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUT[c] ?? c)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

const UNIT_ALIASES: Record<string, WorkshopItemUnit> = {
  stk: "pcs", stck: "pcs", stueck: "pcs", stuck: "pcs", piece: "pcs", pieces: "pcs", pcs: "pcs", st: "pcs", ea: "pcs",
  satz: "set", set: "set", kit: "set",
  l: "liter", ltr: "liter", liter: "liter", litre: "liter", liters: "liter",
};

/** Единица счёта → складская. Неизвестная (`kg`, `m`, `Paar`, `Karton`) → `pcs` + флаг расхождения. */
export function mapUnit(raw: unknown): { unit: WorkshopItemUnit; mismatch: boolean } {
  const key = typeof raw === "string" ? raw.toLowerCase().replace(/[äöüß]/g, (c) => UMLAUT[c] ?? c).replace(/[^a-z]/g, "") : "";
  const unit = UNIT_ALIASES[key];
  return unit ? { unit, mismatch: false } : { unit: "pcs", mismatch: key !== "" };
}

/** Догадка категории из строки модели; снятую `consumables` и всё неизвестное сводим к `other`. */
export function guessCategory(raw: unknown): WorkshopItemCategory {
  const v = typeof raw === "string" ? raw.toLowerCase().trim() : "";
  return (WORKSHOP_ITEM_CATEGORIES as string[]).includes(v) ? (v as WorkshopItemCategory) : "other";
}

/** Нетто из брутто, в центах без накопленной ошибки (обратное к `grossOfNet`). */
export function netOfGross(gross: number, percent = RECEIPT_VAT_PERCENT): number {
  const grossCents = Math.round(gross * 100);
  const netCents = Math.round(grossCents / (1 + percent / 100));
  return netCents / 100;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    // Немецкий формат: «1.234,56» → 1234.56. Берём последнюю «,» или «.» как десятичную.
    const cleaned = v.replace(/\s/g, "");
    const m = cleaned.match(/-?[\d.,]+/);
    if (!m) return null;
    let t = m[0];
    const lastComma = t.lastIndexOf(",");
    const lastDot = t.lastIndexOf(".");
    const dec = Math.max(lastComma, lastDot);
    if (dec >= 0) {
      t = t.slice(0, dec).replace(/[.,]/g, "") + "." + t.slice(dec + 1).replace(/[.,]/g, "");
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown, max = 500): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** ISO-дата `YYYY-MM-DD` или null: модель иногда отдаёт `DD.MM.YYYY` или мусор. */
function isoDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  // День.Месяц.Год или День/Месяц/Год (нем. накладные LKQ/Stahlgruber пишут «08/10/2026»).
  const de = t.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (de) {
    const [, d, m, y] = de;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return null;
}

const CURRENCY_FALLBACK = "EUR";

/**
 * Привести ответ модели к `ParsedInvoice`. Если цены были брутто — пересчитать каждую в
 * нетто (19 %) и пометить счёт. Единицы и категории нормализуются построчно.
 */
export function normalizeInvoice(raw: ParsedInvoiceRaw | null | undefined): ParsedInvoice {
  const r = raw ?? {};
  const gross = r.prices_are_gross === true;
  const rawLines = Array.isArray(r.lines) ? (r.lines as InvoiceLineRaw[]) : [];
  const lines: ParsedLine[] = rawLines.map((l) => {
    const { unit, mismatch } = mapUnit(l?.unit);
    const priceRaw = num(l?.unit_price);
    const totalRaw = num(l?.line_total);
    return {
      description: str(l?.description, 200),
      partNumber: str(l?.part_number, 120),
      quantity: num(l?.quantity),
      unit,
      unitMismatch: mismatch,
      unitPriceNet: priceRaw === null ? null : gross ? netOfGross(priceRaw) : priceRaw,
      lineTotalNet: totalRaw === null ? null : gross ? netOfGross(totalRaw) : totalRaw,
      isGoods: l?.is_goods !== false,
      categoryGuess: guessCategory(l?.category_guess),
    };
  });
  const t = r.totals ?? {};
  const conv = (v: unknown) => {
    const n = num(v);
    return n === null ? null : gross ? netOfGross(n) : n;
  };
  return {
    supplier: str(r.supplier, 120),
    invoiceNumber: str(r.invoice_number, 60),
    invoiceDate: isoDate(r.invoice_date),
    currency: (str(r.currency, 8) || CURRENCY_FALLBACK).toUpperCase(),
    pricesWereGross: gross,
    // Итог нетто модель даёт нетто всегда (MwSt отдельной строкой); при брутто-ценах
    // пересчитываем, чтобы шапка сходилась с пересчитанными строками.
    totals: { net: conv(t.net), vat: conv(t.vat), gross: num(t.gross) },
    lines,
  };
}

/**
 * Сопоставить строку счёта с позицией склада. По умолчанию «к существующей» — ТОЛЬКО при
 * точном нормализованном артикуле (не пустом). Иначе, если имя даёт ≥ 2 общих токена с
 * позицией, — это предложение (`mode: "new"` + `suggestionId`), которое человек подтверждает
 * касанием; при нескольких кандидатах берём с наибольшим совпадением. Архивные — вне игры.
 */
export function matchLineToItem(line: Pick<ParsedLine, "partNumber" | "description">, items: readonly MatchItem[]): LineMatch {
  const live = items.filter((i) => i.archivedAt === null);
  const pn = normalizePartNumber(line.partNumber);
  if (pn.length >= 2) {
    const exact = live.find((i) => normalizePartNumber(i.partNumber) === pn && normalizePartNumber(i.partNumber).length >= 2);
    if (exact) return { mode: "existing", itemId: exact.id };
  }
  const want = new Set(nameTokens(line.description));
  if (want.size === 0) return { mode: "new", suggestionId: null };
  let best: { id: string; overlap: number } | null = null;
  for (const i of live) {
    const overlap = nameTokens(i.name).filter((tk) => want.has(tk)).length;
    if (overlap >= 2 && (!best || overlap > best.overlap)) best = { id: i.id, overlap };
  }
  return { mode: "new", suggestionId: best?.id ?? null };
}

export type LineError = "qty" | "qty_whole" | "price" | "date_future" | "unit_mismatch";

/**
 * Проверка отмеченной строки перед проведением — те же правила, что у ручной формы закупки,
 * чтобы отказ базы не всплыл на «Добавить всё» без указания строки. `unitMismatch` — не
 * ошибка проведения, а предупреждение; возвращаем отдельно, кнопку не блокирует.
 */
export function validateLine(
  line: Pick<ParsedLine, "quantity" | "unit" | "unitPriceNet">,
  today: string,
  invoiceDate: string | null,
): LineError | null {
  if (line.quantity === null || line.quantity <= 0) return "qty";
  if (line.unit !== "liter" && line.quantity !== Math.floor(line.quantity)) return "qty_whole";
  if (line.unitPriceNet !== null && line.unitPriceNet < 0) return "price";
  if (invoiceDate !== null && invoiceDate > today) return "date_future";
  return null;
}

/**
 * Сверка «сумма отмеченных товарных строк» с итогом нетто счёта (находка прогулки № 8).
 * Разница больше цента — жёлтым: модель могла потерять строку или прочесть 1 299 как 129,90.
 */
export function reconcileTotals(
  lines: readonly Pick<ParsedLine, "isGoods" | "lineTotalNet">[],
  checked: readonly boolean[],
  invoiceNet: number | null,
): { sum: number; diff: number | null } {
  let cents = 0;
  lines.forEach((l, idx) => {
    if (checked[idx] && l.isGoods && l.lineTotalNet !== null) cents += Math.round(l.lineTotalNet * 100);
  });
  const sum = cents / 100;
  const diff = invoiceNet === null ? null : Math.round(invoiceNet * 100 - cents) / 100;
  return { sum, diff };
}

/** Единица счёта расходится с единицей уже существующей позиции (пример: литры позиции vs «канистры»). */
export function unitConflictsWithItem(line: Pick<ParsedLine, "unit">, item: Pick<MatchItem, "unit"> | undefined): boolean {
  return item !== undefined && item.unit !== line.unit;
}

/** Складская ли это единица (для сторожей/типобезопасности). */
export function isWorkshopUnit(u: string): u is WorkshopItemUnit {
  return (WORKSHOP_ITEM_UNITS as string[]).includes(u);
}

/** Папка счетов фирмы в бакете documents (кончается на «/»). Тот же путь проверяет CHECK 282. */
export function invoiceFolder(companyId: string): string {
  return `${companyId}/workshop/invoices/`;
}
