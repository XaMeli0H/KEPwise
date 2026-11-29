// /login и замок приложения (Face ID, iOS): когда страница входа вправе снять крышку и выключить
// замок. Только гостю, у которого сессии точно нет. Сбой чтения сессии (база не ответила —
// session_unavailable) или кука сессии без читаемой сессии (сервер авторизации лежит, а access
// token протух — refresh token в куке ещё жив) — не гость: иначе «Выйти» в такую секунду снимало
// крышку и выключало замок без настоящего выхода, и перезапуск или свайп «назад» открывали живую
// сессию без Face ID (ревью 29.11). Решение владельца №166: крышку снимает только гость.

/** Чем кончилось чтение сессии на /login: `ok` — есть, `none` — нет, `failed` — не прочиталась. */
export type SessionRead = "ok" | "none" | "failed";

/** Кука сессии Supabase: `sb-<ref>-auth-token`, большой токен — частями `.0`, `.1`, … */
const AUTH_COOKIE = /^sb-[^.]+-auth-token(?:\.\d+)?$/;

/**
 * Запрос несёт куку сессии. Пустая не в счёт: middleware, не сумев обновить сессию, стирает её
 * в запросе пустым значением. `…-auth-token-code-verifier` (вход по ссылке) — не сессия.
 */
export function hasAuthCookie(cookies: ReadonlyArray<{ name: string; value: string }>): boolean {
  return cookies.some((c) => AUTH_COOKIE.test(c.name) && c.value !== "");
}

/**
 * `signoutForm` — показать форму выхода (её отправит NativeLockSignedOut): `?signout=1` при сессии,
 * незаконченной 2FA, сбое чтения или куке без сессии. Выход сотрёт куки, и после него /login придёт
 * уже гостевой. `guest` — страница снимает крышку и выключает замок: сессии нет, 2FA не ждёт,
 * чтение не упало и куки нет.
 */
export function loginLockDecision(input: {
  read: SessionRead;
  pending: boolean;
  authCookie: boolean;
  signout: boolean;
}): { signoutForm: boolean; guest: boolean } {
  const guest = input.read === "none" && !input.pending && !input.authCookie;
  return { signoutForm: input.signout && !guest, guest };
}
