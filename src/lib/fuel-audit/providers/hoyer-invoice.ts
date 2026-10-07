// src/lib/fuel-audit/providers/hoyer-invoice.ts — счёт Hoyer как источник заправок.
//
// Тонкий слой: читает текст, строит документ, прогоняет шлагбаум и переводит
// проверенный документ в строки, готовые к записи. Ни одной проверки здесь нет
// самой по себе — они все в hoyer-invoice-verify.
import { microToDbNumber } from "../money";
import { normalizeProduct } from "../normalize";
import type { FuelProduct } from "@/types/database";
import { buildInvoiceDoc } from "./hoyer-invoice-doc";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import { verifyInvoiceDoc, type VerifyIssue } from "./hoyer-invoice-verify";

export type ParsedInvoiceRow = {
  row: number;
  cardNumber: string;
  cardLabel: string;
  occurredLocal: string;
  liters: number;
  product: FuelProduct;
  productRaw: string;
  stationRaw: string;
  docNetPrice: string;
  docNetAmount: string;
  docGrossAmount: string;
  docVatRate: string;
};
export type ParsedInvoice = {
  provider: "hoyer";
  sourceKind: "invoice_pdf";
  invoiceNo: string;
  invoiceDate: string;
  docPeriodFrom: string;
  docPeriodTo: string;
  rows: ParsedInvoiceRow[];
  feeTotal: string;
  totals: { net: string; vat: string; gross: string };
  litersByProduct: Record<string, string>;
  /**
   * Оговорки шлагбаума: расхождения с печатными итогами, которые счёт НЕ
   * отклоняют (округление и названия у Hoyer). Человек видит их в предпросмотре.
   */
  checkNotes: VerifyIssue[];
};

/** Счёт не сошёлся. Наружу уходят отклоняющие расхождения: человек увидит, где именно. */
export class InvoiceVerifyError extends Error {
  // Обычное поле, а не параметрическое свойство конструктора: node в режиме
  // снятия типов последнее не поддерживает, а скрипт сверки с настоящим счётом
  // должен запускаться без лишних зависимостей.
  readonly issues: VerifyIssue[];
  constructor(issues: VerifyIssue[]) {
    super("invoice_not_verified");
    this.name = "InvoiceVerifyError";
    this.issues = issues;
  }
}

export async function parseHoyerInvoicePdf(buffer: Buffer): Promise<ParsedInvoice> {
  const doc = buildInvoiceDoc(await readInvoiceTextPages(buffer));
  const issues = verifyInvoiceDoc(doc);
  const blocking = issues.filter((i) => i.blocking);
  if (blocking.length) throw new InvoiceVerifyError(blocking);

  const rows: ParsedInvoiceRow[] = [];
  let n = 0;
  const litersByProduct = new Map<FuelProduct, bigint>();
  for (const b of doc.blocks) {
    for (const r of b.rows) {
      const product = normalizeProduct(r.productRaw);
      litersByProduct.set(product, (litersByProduct.get(product) ?? 0n) + r.liters);
      rows.push({
        row: ++n,
        cardNumber: r.card,
        // Второе значение карты из документа в базу пишется, на экранах не показывается
        // (решение владельца 21.09) — строка заправки это копия документа. С 07.10 по нему
        // находится карта, заведённая не по номеру (`cardByDocLabel`).
        cardLabel: b.label,
        occurredLocal: `${r.date}T${r.time}`,
        liters: Number(microToDbNumber(r.liters, 2)),
        product,
        productRaw: r.productRaw,
        stationRaw: r.stationRaw,
        docNetPrice: microToDbNumber(r.netPrice, 4),
        docNetAmount: microToDbNumber(r.net, 2),
        docGrossAmount: microToDbNumber(r.gross, 2),
        docVatRate: microToDbNumber(r.vatRate, 2),
      });
    }
  }
  const feeTotal = doc.blocks.flatMap((b) => b.fees).reduce((s, f) => s + f.net, 0n);
  return {
    provider: "hoyer",
    sourceKind: "invoice_pdf",
    invoiceNo: doc.invoiceNo,
    invoiceDate: doc.invoiceDate,
    docPeriodFrom: doc.docPeriodFrom,
    docPeriodTo: doc.docPeriodTo,
    rows,
    feeTotal: microToDbNumber(feeTotal, 2),
    totals: {
      net: microToDbNumber(doc.totals.net ?? 0n, 2),
      vat: microToDbNumber(doc.totals.vat ?? 0n, 2),
      gross: microToDbNumber(doc.totals.gross ?? 0n, 2),
    },
    litersByProduct: Object.fromEntries(
      [...litersByProduct.entries()].map(([p, v]) => [p, microToDbNumber(v, 2)]),
    ),
    checkNotes: issues.filter((i) => !i.blocking),
  };
}
