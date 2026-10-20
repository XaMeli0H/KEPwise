// Правила Face ID в приложении: чистая логика без DOM (клиент — biometric-client.ts).
export const BIOMETRIC_PLUGIN = "BiometricLogin";
/** Отметка «вход только что ушёл с Face ID» — ждёт результата входа. Значение — откуда
 *  вход: `save` (пароль введён руками и сохранён) или `faceid` (подставлен из Keychain). */
export const PENDING_KEY = "kw-faceid:pending";
export type PendingOrigin = "save" | "faceid";

export type BiometricKind = "faceId" | "touchId";
/** Коды ошибок плагина (read/save). Неизвестный код клиент приводит к `failed`. */
export const BIOMETRIC_ERROR_CODES = ["cancelled", "notFound", "lockout", "unavailable", "failed", "invalid"] as const;
export type BiometricErrorCode = (typeof BIOMETRIC_ERROR_CODES)[number];

/** Галочка «Входить по Face ID» включена сама: биометрия есть, записи ещё нет. */
export function checkboxDefault(f: { available: boolean; stored: boolean }): boolean {
  return f.available && !f.stored;
}

/** Окно Face ID открывается само один раз — не после ошибки и не после выхода. */
export function shouldAutoStart(f: { stored: boolean; hasErrorParam: boolean; hasSignoutParam: boolean; alreadyTried: boolean }): boolean {
  return f.stored && !f.hasErrorParam && !f.hasSignoutParam && !f.alreadyTried;
}

/**
 * Вход не прошёл. Опечатка при первом сохранении (`save`) — стереть молча: человек Face ID
 * ещё не включал. Пароль из Keychain не подошёл (`faceid` или запись без отметки) — стереть
 * и сказать: пароль сменили, Face ID надо включить заново.
 */
export function afterLoginError(f: { error: string | null; pending: PendingOrigin | null; stored: boolean }): "clear-silent" | "clear-and-tell" | "keep" {
  if (f.error !== "invalid_credentials") return "keep";
  if (f.pending === "save") return "clear-silent";
  if (f.pending === "faceid" || f.stored) return "clear-and-tell";
  return "keep";
}

/** Отмена и «записи нет» — не ошибки для человека. */
export function biometricErrorKey(code: string | undefined): "faceIdLockout" | "faceIdFailed" | null {
  if (code === "cancelled" || code === "notFound") return null;
  if (code === "lockout") return "faceIdLockout";
  return "faceIdFailed";
}

export function methodLabel(kind: BiometricKind): "Face ID" | "Touch ID" {
  return kind === "touchId" ? "Touch ID" : "Face ID";
}
