// src/lib/fuel-audit/providers/index.ts — реестр адаптеров выписок по провайдеру.
import { parseHoyerXlsx, type ParsedStatement } from "./hoyer";
export { splitStation, StatementFormatError, type ParsedRow, type ParsedStatement } from "./hoyer";

export const STATEMENT_PROVIDERS = ["hoyer"] as const;
export type StatementProvider = (typeof STATEMENT_PROVIDERS)[number];

export function parseStatement(provider: StatementProvider, buffer: ArrayBuffer | Buffer): Promise<ParsedStatement> {
  switch (provider) {
    case "hoyer":
      return parseHoyerXlsx(buffer);
  }
}

export { parseHoyerInvoicePdf, InvoiceVerifyError, type ParsedInvoice, type ParsedInvoiceRow } from "./hoyer-invoice";
export { InvoiceLayoutError, CreditNoteError } from "./hoyer-invoice-doc";
export { NoTextLayerError } from "./hoyer-invoice-text";
export type { VerifyIssue } from "./hoyer-invoice-verify";

export type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf";

/**
 * Что за файл принесли. По расширению И по типу: браузер иногда не ставит тип,
 * а расширение человек может переименовать — совпасть должно хотя бы одно.
 */
export function sourceKindOf(fileName: string, mimeType: string): StatementSourceKind | null {
  const name = fileName.toLowerCase();
  if (name.endsWith(".pdf") || mimeType === "application/pdf") return "invoice_pdf";
  if (name.endsWith(".xlsx") || mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return "umsatzliste_xlsx";
  }
  return null;
}
