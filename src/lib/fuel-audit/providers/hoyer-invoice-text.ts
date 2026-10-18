// Чтение PDF переехало в src/lib/pdf/text.ts (им пользуется и Warenschaden).
// Под старыми именами оставлено, чтобы потребители и тесты не менялись.
export {
  readPdfTextPages as readInvoiceTextPages,
  NoTextLayerError,
  PdfUnreadableError,
} from "@/lib/pdf/text";
export type { TextCell, TextRow, TextPage } from "@/lib/pdf/text";
