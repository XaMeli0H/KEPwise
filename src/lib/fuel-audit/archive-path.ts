// src/lib/fuel-audit/archive-path.ts — единственный допустимый путь исходника выписки в бакете imports.
// Совпадает с ограничением fuel_statements_archive_path_own и политикой загрузки (миграция 151).
export function fuelStatementArchivePath(orgId: string, statementId: string): string {
  return `${orgId}/fuel-statements/${statementId}.xlsx`;
}
