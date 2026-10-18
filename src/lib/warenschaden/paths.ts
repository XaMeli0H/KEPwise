// Пути бумаг Warenschaden в бакете `documents`: `<org_id>/warenschaden/<uuid>.<ext>`.
// Чистая логика без I/O — копия photo-paths жалоб с другим сегментом.
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

export function warenschadenPrefix(orgId: string): string {
  return `${orgId}/warenschaden/`;
}

/** Ключи приходят из браузера, а удаляются служебным ключом мимо RLS: чужой путь — удаление чужого файла. */
export function ownWarenschadenPaths(paths: readonly string[], orgId: string): string[] {
  const prefix = warenschadenPrefix(orgId);
  return paths.filter((p) => typeof p === "string" && isOwnedObjectPath(p, prefix));
}

/** Требование уезжает с водителем в другое депо, файл остаётся под старым: принимаем папки всей компании. */
export function deletableWarenschadenPaths(paths: readonly string[], companyOrgIds: readonly string[]): string[] {
  const prefixes = companyOrgIds.map(warenschadenPrefix);
  return paths.filter((p) => typeof p === "string" && prefixes.some((prefix) => isOwnedObjectPath(p, prefix)));
}
