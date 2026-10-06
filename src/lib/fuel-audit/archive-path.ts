// src/lib/fuel-audit/archive-path.ts — единственный допустимый путь исходника выписки в бакете imports.
// Совпадает с проверкой пути `fuel_statements_archive_path_check` и политиками хранилища (151, 168, 230).
//
// С 230 НОВЫЕ файлы ложатся под голову компании (`<голова>/fuel-statements/<id>.<ext>`): туда
// же, где лежит сама выписка, — иначе политика загрузки 230 не пустит. Старые файлы депо
// (до 230; на проде — только у демо) остаются в папке депо: Storage не переименовываем, а
// выписка переехала в голову. Поэтому проверки «это ровно путь этой выписки» перед удалением
// (откат выписки, откат счёта, чистка 90 дней) принимают папку ЛЮБОЙ локации своей компании —
// и только её: ключ сервиса видит весь бакет, и путь чужой фирмы стёр бы чужие файлы.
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

/**
 * `path` — ровно путь выписки `statementId` в папке одной из `companyOrgIds` (голова и депо
 * компании выписки). Сравнение строк целиком, без разбора: «оканчивается на /<id>» пропустило
 * бы папку чужой фирмы.
 */
export function isFuelStatementArchivePath(
  path: string,
  statementId: string,
  kind: StatementSourceKind,
  companyOrgIds: readonly string[],
): boolean {
  return companyOrgIds.some((org) => path === fuelStatementArchivePath(org, statementId, kind));
}
