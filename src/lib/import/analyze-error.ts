// src/lib/import/analyze-error.ts — код отказа /api/import/analyze → ключ текста
// мастера импорта. Вынесено из import-wizard.tsx, чтобы таблицу можно было проверить.
//
// «Все локации» (ревью Batch A, 08.10): маршрут отказывает кодом allLocPickToEdit
// (editRefusalCode) — мастер называет причину «выбери локацию», а не общее «Не удалось».

const ANALYZE_ERROR_KEYS: Record<string, string> = {
  not_configured: "importNotConfigured",
  ai_disabled: "aiDisabledByOrg",
  unsupported: "importUnsupported",
  too_large: "importUnsupported",
  ai_limit_reached: "aiLimitReached",
  preview_failed: "importPreviewFailed",
  import_archive_failed: "invImpArchiveFailed",
  allLocPickToEdit: "allLocPickToEdit",
  // Согласие на ИИ (272): мастер показывает диалог сам; текст — если человек отказался.
  aiConsentRequired: "aiConsentRequired",
};

/** Ключ текста ошибки разбора файла; неизвестный код — «importFailed». */
export function importAnalyzeErrorKey(code: unknown): string {
  return (typeof code === "string" && Object.hasOwn(ANALYZE_ERROR_KEYS, code) && ANALYZE_ERROR_KEYS[code]) || "importFailed";
}
