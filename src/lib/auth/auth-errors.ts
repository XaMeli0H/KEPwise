// Текст ошибки GoTrue → i18n-ключ. Отдельный модуль (не "use server"), чтобы
// его могли импортировать и team.ts, и platform.ts: раньше эта регулярка была
// скопирована в трёх местах.
export function authErrorKey(message?: string): string {
  const m = message ?? "";
  if (!m) return "error";
  // Смена пароля (L14, 27.09): английский текст GoTrue раньше доезжал до экрана как есть.
  if (/should be different|same_password|same as the old/i.test(m)) return "errPasswordSame";
  if (/password should be at least|weak.?password|password is too short/i.test(m)) return "passwordTooShort";
  if (/auth session missing|session.*(expired|not found)|jwt expired/i.test(m)) return "errSessionExpired";
  if (/aal2|mfa|assurance level/i.test(m)) return "errTwoFaCodeRequired";
  if (/registered|already|exists/i.test(m)) return "emailExists";
  if (/unable to validate email|invalid format/i.test(m)) return "emailInvalid";
  if (/rate limit|only request this after|too many/i.test(m)) return "inviteRateLimited";
  if (/sending|smtp|mailer/i.test(m)) return "emailSendFailed";
  return "error";
}
