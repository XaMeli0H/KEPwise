// Пути фото бумаг жалобы в бакете `documents`: `<org_id>/complaints/<uuid>.<ext>`
// (см. photo.ts). Чистая логика без I/O — её делят сервер и тест.
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

export function complaintPhotoPrefix(orgId: string): string {
  return `${orgId}/complaints/`;
}

/**
 * Оставляет только пути в папке жалоб своей фирмы. Ключи фото приходят из
 * браузера, а удаляются служебным ключом, который RLS не спрашивает: чужой
 * путь в жалобе значил бы удаление файла другой фирмы.
 */
export function ownComplaintPhotoPaths(paths: readonly string[], orgId: string): string[] {
  const prefix = complaintPhotoPrefix(orgId);
  return paths.filter((p) => typeof p === "string" && isOwnedObjectPath(p, prefix));
}
