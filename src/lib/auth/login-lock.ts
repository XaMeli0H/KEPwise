// /login и замок приложения (Face ID, iOS): когда страница входа вправе снять крышку и выключить
// замок. Только гостю, у которого сессии точно нет. Сбой чтения сессии (база не ответила —
// session_unavailable) или кука сессии без читаемой сессии (сервер авторизации лежит, а access
// token протух — refresh token в куке ещё жив) — не гость: иначе «Выйти» в такую секунду снимало
// крышку и выключало замок без настоящего выхода, и перезапуск или свайп «назад» открывали живую
// сессию без Face ID (ревью 29.11). Решение владельца №166: крышку снимает только гость.

/** Чем кончилось чтение сессии на /login: `ok` — есть, `none` — нет, `failed` — не прочиталась. */
export type SessionRead = "ok" | "none" | "failed";

/**
 * Имя куки сессии ЭТОГО проекта — так его строит supabase-js: `sb-<первая метка хоста
 * Supabase>-auth-token`. Кука с другим ключом (осталась после смены NEXT_PUBLIC_SUPABASE_URL) —
 * не наша сессия: её не сотрут ни middleware, ни выход, и с ней /login никогда не стал бы
 * гостевым — при выключенной биометрии человек застрял бы под крышкой (ревью 29.11).
 */
export function authCookieName(supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  try {
    const label = new URL(supabaseUrl ?? "").hostname.split(".")[0];
    return label ? `sb-${label}-auth-token` : null;
  } catch {
    return null;
  }
}

// Часть большой куки: `<ключ>.<номер>` без ведущих нулей — правило CHUNK_LIKE_REGEX @supabase/ssr.
function isChunkOf(name: string, key: string): boolean {
  return name.startsWith(`${key}.`) && /^(?:0|[1-9]\d*)$/.test(name.slice(key.length + 1));
}

/**
 * Запрос несёт куку сессии этого проекта — целиком или частями `.0`, `.1`, … Пустая не в счёт:
 * middleware, не сумев обновить сессию, стирает её в запросе пустым значением.
 * `…-auth-token-code-verifier` (вход по ссылке) — не сессия.
 */
export function hasAuthCookie(
  cookies: ReadonlyArray<{ name: string; value: string }>,
  supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): boolean {
  const key = authCookieName(supabaseUrl);
  if (!key) return false;
  return cookies.some((c) => c.value !== "" && (c.name === key || isChunkOf(c.name, key)));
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
