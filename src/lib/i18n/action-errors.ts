// Единая маскировка ошибок server actions для UI.
//
// `t()` при неизвестном ключе возвращает сам ключ. Раньше экшены умели вернуть
// сырой `error.message` Postgres/GoTrue, и он показывался пользователю как есть
// («duplicate key value violates unique constraint …») на любой локали.
// Здесь единый белый список: известный ключ переводим, всё остальное — generic
// "error", а сырой текст уходит в консоль, чтобы не потеряться при отладке.
export const KNOWN_ACTION_ERRORS = new Set([
  "notFound",
  "alreadyLinked",
  "emailExists",
  "emailInvalid",
  "serviceKeyMissing",
  "inviteRateLimited",
  "emailSendFailed",
  "forbidden",
  "ownerEmailRequired",
  "ownerLinkFailed",
  "error",
]);

// Возвращает i18n-ключ, который можно безопасно отдать в t().
export function actionErrorKey(raw?: string): string {
  return raw && KNOWN_ACTION_ERRORS.has(raw) ? raw : "error";
}

// То же + не теряем неизвестный текст: он уходит в консоль браузера.
export function reportActionError(raw?: string): string {
  const key = actionErrorKey(raw);
  if (raw && raw !== key) console.error("[action error]", raw);
  return key;
}

// Снэйк-кейс коды server actions → i18n-ключи. Экшены исторически возвращают
// технические коды (invalid_signatures, vehicle_not_found …) — без карты они
// утекали в UI как есть. Неизвестный код через tError() станет общим "error".
export const ACTION_ERROR_ALIASES: Record<string, string> = {
  unauthorized: "error",
  invalid_mark: "error",
  invalid_payload: "error",
  invalid_photo: "dmgPhotoError",
  invalid_signatures: "errSignatureInvalid",
  invalid_signature_image: "errSignatureInvalid",
  vehicle_not_found: "notFound",
  culprit_not_found: "notFound",
  marks_not_found: "notFound",
  inspection_not_found: "notFound",
  already_closed: "dmgErrAlreadyClosed",
  already_complete: "errAlreadyComplete",
  telemRateLimit: "telemRateLimitMsg",
  failed: "error",
};
