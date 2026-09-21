// src/lib/fuel-audit/archive-path.ts — единственный допустимый путь исходника выписки в бакете imports.
// Совпадает с ограничением fuel_statements_archive_path_own и политикой загрузки (миграции 151, 168).
import type { StatementSourceKind } from "./providers";

/**
 * Расширение — по виду источника (168): у выписки .xlsx, у счёта .pdf. Умолчание
 * оставлено выпискам, чтобы прежние вызовы (чистка 90 дней, откат выписки) читались
 * как раньше; для счёта вид передают явно.
 */
export function fuelStatementArchivePath(
  orgId: string,
  statementId: string,
  kind: StatementSourceKind = "umsatzliste_xlsx",
): string {
  const ext = kind === "invoice_pdf" ? "pdf" : "xlsx";
  return `${orgId}/fuel-statements/${statementId}.${ext}`;
}
