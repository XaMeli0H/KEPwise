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
export { NoTextLayerError, PdfUnreadableError } from "./hoyer-invoice-text";
export type { VerifyIssue } from "./hoyer-invoice-verify";

// Вид файла живёт в модуле-листе `../source-kind`: его спрашивает и экран загрузки,
// а через этот файл в браузерный бандл уехали бы exceljs и pdfjs-dist.
export { sourceKindOf, XLSX_MIME, type StatementSourceKind } from "../source-kind";
