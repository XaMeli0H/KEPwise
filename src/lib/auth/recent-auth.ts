// src/lib/auth/recent-auth.ts — чем и когда человек подтвердил эту сессию.
//
// JWT Supabase несёт `amr`: список способов входа этой сессии с моментом
// (секунды). По нему отличаем сессию из письма (приглашение, сброс пароля) от
// обычного входа паролем, и свежий вход — от давнего. Без I/O: правила
// проверяются тестом.

export type AmrEntry = { method: string; timestamp: number };

/** Способы, которыми сессию даёт ССЫЛКА из письма, а не пароль. */
const LINK_METHODS = new Set(["invite", "recovery", "otp", "magiclink", "email/signup"]);

/** Сколько живёт право «задать пароль без старого» после входа по ссылке. */
export const LINK_SESSION_MAX_AGE_SEC = 60 * 60;
/** Что считаем «только что вошёл» для чувствительного действия без пароля. */
export const RECENT_LOGIN_MAX_AGE_SEC = 10 * 60;

export function amrOf(claims: unknown): AmrEntry[] {
  const raw = (claims as { amr?: unknown } | null | undefined)?.amr;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (e): e is AmrEntry =>
      Boolean(e) && typeof (e as AmrEntry).method === "string" && typeof (e as AmrEntry).timestamp === "number",
  );
}

/**
 * Сессия пришла по ссылке из письма (приглашение или «Забыли пароль?») не
 * раньше `maxAgeSec` назад. Только такой сессии можно задать пароль, не
 * спрашивая старый: иначе любой, кто сел за чужой открытый браузер, сменил бы
 * пароль владельцу и забрал аккаунт.
 */
export function isFreshLinkSession(amr: AmrEntry[], nowSec: number, maxAgeSec = LINK_SESSION_MAX_AGE_SEC): boolean {
  return amr.some((e) => LINK_METHODS.has(e.method) && nowSec - e.timestamp <= maxAgeSec && e.timestamp <= nowSec + 60);
}

/** Любой способ входа этой сессии был не раньше `maxAgeSec` назад. */
export function isRecentLogin(amr: AmrEntry[], nowSec: number, maxAgeSec = RECENT_LOGIN_MAX_AGE_SEC): boolean {
  return amr.some((e) => nowSec - e.timestamp <= maxAgeSec && e.timestamp <= nowSec + 60);
}
