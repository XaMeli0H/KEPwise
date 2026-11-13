// Путь в хранилище вида `<id локации своей компании>/…` — чистая проверка без базы.
// Живёт отдельно от `reports/image-prep.ts`, чтобы страницу, которой нужна только
// проверка пути, не тянуть за собой sharp.

/**
 * Граница загрузчика: сервисный ключ качает только путь вида `<id локации компании>/…`.
 * Файлы после переезда остаются под префиксом старой локации — поэтому список, а не
 * одна организация. Отказ: ведущий слэш, обратный слэш, пустой сегмент, `.`/`..`,
 * `?`/`#`/`%` (путь идёт в URL запроса к Storage) и управляющие символы.
 */
export function isCompanyStoragePath(path: string, companyOrgIds: string[]): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 500) return false;
  if (path.startsWith("/") || /[\\?#%]/.test(path)) return false;
  for (const ch of path) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return false;
  }
  const segments = path.split("/");
  if (segments.length < 2 || segments.some((s) => s === "" || s === "." || s === "..")) return false;
  return companyOrgIds.some((id) => id.length > 0 && segments[0] === id);
}
