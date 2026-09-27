// src/lib/auth/verify-password.ts — проверить пароль человека, не трогая его сессию.
//
// Зачем отдельно (M3, прогон 27.09). Смена пароля и почты входа проверяла
// старый пароль публичным входом, а при включённой капче (Turnstile) тот
// отвечал «нет токена капчи» — и проверку молча ПРОПУСКАЛИ. Значит, любой за
// чужим открытым браузером менял пароль, не зная старого.
//
// Капча GoTrue не применяется к запросу с административными правами
// (Authorization сервисной роли) — это и есть серверная проверка без виджета.
// Проверено локально 27.09: публичный ключ → `captcha_failed`, сервисный →
// вход/`invalid_credentials`. Временную сессию проверки тут же гасим
// (`scope: "local"` — только её, не все сессии человека).
//
// Не "use server": вызывается из действий, из браузера недоступна.
import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

export type PasswordCheck =
  /** Пароль верный. */
  | "ok"
  /** Пароль неверный. */
  | "wrong"
  /** Слишком много попыток — GoTrue держит лимит. */
  | "rate_limited"
  /** Проверить не удалось (нет ключа, капча без обхода, сеть). Вызывающий решает fail-closed. */
  | "unavailable";

export async function verifyOwnPassword(email: string, password: string): Promise<PasswordCheck> {
  if (!email || !password) return "wrong";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return "unavailable";
  const client = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      if (/invalid login|invalid cred/i.test(error.message) || error.code === "invalid_credentials") return "wrong";
      if (/rate limit|too many/i.test(error.message) || error.status === 429) return "rate_limited";
      console.error("[verifyOwnPassword]", error.code ?? "", error.message);
      return "unavailable";
    }
    if (data.session) {
      const { error: outErr } = await client.auth.signOut({ scope: "local" });
      if (outErr) console.warn("[verifyOwnPassword] temp session not revoked:", outErr.message);
    }
    return "ok";
  } catch (e) {
    console.error("[verifyOwnPassword]", e instanceof Error ? e.message : String(e));
    return "unavailable";
  }
}
