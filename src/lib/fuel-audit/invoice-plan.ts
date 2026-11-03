// src/lib/fuel-audit/invoice-plan.ts — что даст загрузка счёта.
//
// Чистая функция. Отличие от плана выписки (import-plan.ts) в одном, но
// важном: знакомая строка здесь не «пропускается», а идёт на ПОДТВЕРЖДЕНИЕ —
// счёт дописывает ей свои денежные колонки, не меняя владельца строки.
import { invoicePeriodForRows } from "./period";
import { txKey } from "./normalize";
import { PRODUCT_ORDER, hasHolderOn, planCards, type PlanCard } from "./import-plan";
import type { ParsedInvoice, ParsedInvoiceRow } from "./providers";
import type { FuelProduct } from "@/types/database";

export type InvoicePlan = {
  invoiceNo: string;
  invoiceDate: string;
  docPeriodFrom: string;
  docPeriodTo: string;
  periodFrom: string;
  periodTo: string;
  rowsTotal: number;
  newRows: ParsedInvoiceRow[];
  confirmRows: { txKey: string; row: ParsedInvoiceRow }[];
  /** `label` — второе значение карты в документе («KURIER 2», «2642290»). */
  unknownCards: { cardNumber: string; label: string; count: number }[];
  cardsWithoutHolder: { cardNumber: string; label: string; count: number }[];
  newStations: string[];
  byProduct: { product: FuelProduct; count: number }[];
  totals: ParsedInvoice["totals"];
  feeTotal: string;
  litersByProduct: Record<string, string>;
  /** Период пересекается с уже загруженной выпиской, а совпавших строк ноль. */
  overlapWarning: boolean;
  /** За период уже есть счёт из PDF, и этот — другой: суммы сложатся (176). */
  addsToInvoice: boolean;
  /** Номера уже загруженных счетов периода — для понятного предупреждения. */
  existingInvoiceNo: string;
  /** За этот период уже есть итог с ДРУГИМИ суммами (ручной ввод). */
  invoiceConflict: { net: number; gross: number | null } | null;
  /** Оговорки шлагбаума — не отклонили счёт, но человек их видит до записи. */
  checkNotes: ParsedInvoice["checkNotes"];
};

export function planInvoice(
  parsed: ParsedInvoice,
  existingKeys: Set<string>,
  cards: PlanCard[],
  stationNames: Set<string>,
  overlap: { hasStatementInPeriod: boolean },
  existingInvoice:
    | { net_total: number; gross_total: number | null; source?: string | null; invoice_no?: string | null }
    | null,
): InvoicePlan {
  // Тот же поиск карты, что у выписки и резолвера: номер, затем второе значение документа.
  const cardOf = planCards(cards, parsed.provider);

  const newRows: ParsedInvoiceRow[] = [];
  const confirmRows: { txKey: string; row: ParsedInvoiceRow }[] = [];
  type CardCount = { cardNumber: string; label: string; count: number };
  const unknown = new Map<string, CardCount>();
  const noHolder = new Map<string, CardCount>();
  const bump = (m: Map<string, CardCount>, r: ParsedInvoiceRow) => {
    const e = m.get(r.cardNumber) ?? { cardNumber: r.cardNumber, label: r.cardLabel, count: 0 };
    e.count += 1;
    m.set(r.cardNumber, e);
  };
  const stations = new Set<string>();
  const products = new Map<FuelProduct, number>();

  for (const r of parsed.rows) {
    const key = txKey(parsed.provider, r.cardNumber, r.occurredLocal, r.liters);
    if (existingKeys.has(key)) confirmRows.push({ txKey: key, row: r });
    else newRows.push(r);

    const day = r.occurredLocal.slice(0, 10);
    const card = cardOf(r.cardNumber, r.cardLabel, day);
    if (!card) bump(unknown, r);
    else if (!hasHolderOn(card, day)) bump(noHolder, r);

    // Имя станции — как напечатано; разбор адреса к счёту не применяется.
    if (!stationNames.has(r.stationRaw)) stations.add(r.stationRaw);
    products.set(r.product, (products.get(r.product) ?? 0) + 1);
  }

  // Период — КАЛЕНДАРНАЯ половина: на ней стоят пресеты экрана, ключи находок
  // и поиск итогов счёта. Даты документа лежат рядом, справочно. Половина — по
  // большинству строк счёта (invoicePeriodForRows), то же правило, что в buildPlan.
  const half = invoicePeriodForRows(
    parsed.rows.map((r) => r.occurredLocal),
    parsed.docPeriodFrom || parsed.invoiceDate,
  );

  const netNum = Number(parsed.totals.net);
  const grossNum = Number(parsed.totals.gross);
  // За половину месяца приходит и ДВА счёта (176, решение владельца 23.09):
  // второй ДОБАВЛЯЕТСЯ к первому, а не затирает его. Значит «другая сумма» —
  // больше не конфликт, если прежний итог собран из загруженных счетов и этот
  // счёт среди них ещё не числится: он просто станет новым слагаемым.
  const knownNumbers = (existingInvoice?.invoice_no ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  const addsToInvoice =
    existingInvoice?.source === "invoice_pdf" && !knownNumbers.includes(parsed.invoiceNo.trim());
  const conflict =
    existingInvoice &&
    !addsToInvoice &&
    (Math.abs(existingInvoice.net_total - netNum) > 0.02 ||
      (existingInvoice.gross_total !== null && Math.abs(existingInvoice.gross_total - grossNum) > 0.005))
      ? { net: existingInvoice.net_total, gross: existingInvoice.gross_total }
      : null;

  return {
    invoiceNo: parsed.invoiceNo,
    invoiceDate: parsed.invoiceDate,
    docPeriodFrom: parsed.docPeriodFrom,
    docPeriodTo: parsed.docPeriodTo,
    periodFrom: half.from,
    periodTo: half.to,
    rowsTotal: parsed.rows.length,
    newRows,
    confirmRows,
    unknownCards: [...unknown.values()],
    cardsWithoutHolder: [...noHolder.values()],
    newStations: [...stations],
    byProduct: PRODUCT_ORDER.filter((p) => products.has(p)).map((product) => ({ product, count: products.get(product)! })),
    totals: parsed.totals,
    feeTotal: parsed.feeTotal,
    litersByProduct: parsed.litersByProduct,
    // Пересечение есть, а совпало НИ ОДНОЙ строки — скорее всего, время в
    // источниках разное, и загрузка задвоит расход. Спрашиваем до записи.
    overlapWarning: overlap.hasStatementInPeriod && confirmRows.length === 0 && parsed.rows.length > 0,
    invoiceConflict: conflict,
    addsToInvoice: Boolean(addsToInvoice),
    existingInvoiceNo: knownNumbers.join(", "),
    checkNotes: parsed.checkNotes,
  };
}

/**
 * Прежний итог периода из строки `fuel_invoices` — в том виде, в каком его ждёт
 * `planInvoice`. ВСЕ четыре поля (ночной аудит 27.09): до этого действие передавало
 * только суммы, `addsToInvoice` никогда не срабатывал, и законный второй счёт за ту же
 * половину (176) пугал рамкой «загрузка перезапишет сумму» с суммой первого счёта.
 */
export function existingInvoiceForPlan(
  row: { net_total: number | string; gross_total: number | string | null; source?: string | null; invoice_no?: string | null } | null,
): { net_total: number; gross_total: number | null; source: string | null; invoice_no: string | null } | null {
  if (!row) return null;
  return {
    net_total: Number(row.net_total),
    gross_total: row.gross_total === null ? null : Number(row.gross_total),
    source: row.source ?? null,
    invoice_no: row.invoice_no ?? null,
  };
}
