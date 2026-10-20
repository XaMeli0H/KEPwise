// Правила Face ID в приложении: чистая логика без DOM (клиент — biometric-client.ts).
export const BIOMETRIC_PLUGIN = "BiometricLogin";
/** Отметка «вход только что ушёл с сохранением в Face ID» — ждёт результата входа. */
export const PENDING_KEY = "kw-faceid:pending";

export type BiometricKind = "faceId" | "touchId";
export type BiometricErrorCode = "cancelled" | "notFound" | "lockout" | "unavailable" | "failed" | "invalid";

/** Галочка «Входить по Face ID» включена сама: биометрия есть, записи ещё нет. */
export function checkboxDefault(f: { available: boolean; stored: boolean }): boolean {
  return f.available && !f.stored;
}

/** Окно Face ID открывается само один раз — не после ошибки и не после выхода. */
export function shouldAutoStart(f: { stored: boolean; hasErrorParam: boolean; hasSignoutParam: boolean; alreadyTried: boolean }): boolean {
  return f.stored && !f.hasErrorParam && !f.hasSignoutParam && !f.alreadyTried;
}

export function afterLoginError(f: { error: string | null; pending: boolean; stored: boolean }): "clear-silent" | "clear-and-tell" | "keep" {
  if (f.error !== "invalid_credentials") return "keep";
  if (f.pending) return "clear-silent";
  if (f.stored) return "clear-and-tell";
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
