// Текст ошибки GoTrue → i18n-ключ. Отдельный модуль (не "use server"), чтобы
// его могли импортировать и team.ts, и platform.ts: раньше эта регулярка была
// скопирована в трёх местах.
export function authErrorKey(message?: string): string {
  const m = message ?? "";
  if (!m) return "error";
  if (/registered|already|exists/i.test(m)) return "emailExists";
  if (/unable to validate email|invalid format/i.test(m)) return "emailInvalid";
  if (/rate limit|only request this after|too many/i.test(m)) return "inviteRateLimited";
  if (/sending|smtp|mailer/i.test(m)) return "emailSendFailed";
  return "error";
}
