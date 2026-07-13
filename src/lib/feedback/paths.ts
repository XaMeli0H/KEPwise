// Валидация storage-пути фото поддержки: строго <org_id>/feedback/<uuid>.jpg.
// Клиент мог бы прислать чужой путь — сверяем префикс с организацией сессии.
const FEEDBACK_PHOTO_RE =
  /^feedback\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;

export function isValidFeedbackPhotoPath(orgId: string, path: string): boolean {
  if (!path.startsWith(`${orgId}/`)) return false;
  return FEEDBACK_PHOTO_RE.test(path.slice(orgId.length + 1));
}
