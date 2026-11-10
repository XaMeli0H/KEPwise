// scripts/showcase/session.ts — вход в локальное приложение без формы и без Turnstile.
//
// Зачем: форма входа проверяет капчу на стороне GoTrue, а контейнер Supabase временами
// не дотягивается до Cloudflare (siteverify, таймаут 10 с) — вход падает с `?error=generic`
// у всех разом (25.10 и снова 10.11, посреди съёмки). Съёмке капча ни к чему: сессию
// выдаёт служебный ключ (magic link → verify), и в браузер она попадает той же кукой,
// какую кладёт @supabase/ssr. Заодно так входят сразу несколько человек — «Online: 6» в чате.
//
// Только локальный стек: служебного ключа облака у скриптов съёмки нет и быть не должно.

export interface BrowserCookie {
  name: string;
  value: string;
  url: string;
}

/** Предел одной куки у @supabase/ssr: длиннее — режется на `имя.0`, `имя.1`… */
const CHUNK = 3180;

/** Куки сессии пользователя `email` для приложения на `appUrl`. */
export async function sessionCookies(opts: {
  supabaseUrl: string;
  serviceKey: string;
  email: string;
  appUrl: string;
}): Promise<BrowserCookie[]> {
  const { supabaseUrl, serviceKey, email, appUrl } = opts;
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl)) {
    throw new Error(`sessionCookies: только локальный стек, не ${supabaseUrl}`);
  }
  const headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" };

  const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "magiclink", email }),
  });
  const link = (await linkRes.json()) as { hashed_token?: string; properties?: { hashed_token?: string }; msg?: string };
  const hashed = link.hashed_token ?? link.properties?.hashed_token;
  if (!linkRes.ok || !hashed) throw new Error(`generate_link ${email}: ${linkRes.status} ${link.msg ?? ""}`);

  const verifyRes = await fetch(
    `${supabaseUrl}/auth/v1/verify?token=${hashed}&type=magiclink&redirect_to=${encodeURIComponent(`${appUrl}/`)}`,
    { redirect: "manual", headers: { apikey: serviceKey } },
  );
  const location = verifyRes.headers.get("location") ?? "";
  const fragment = new URLSearchParams(location.slice(location.indexOf("#") + 1));
  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (!accessToken || !refreshToken) throw new Error(`verify ${email}: в ответе нет сессии (${verifyRes.status} ${location.slice(0, 120)})`);

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${accessToken}` } });
  if (!userRes.ok) throw new Error(`user ${email}: ${userRes.status}`);
  const user = await userRes.json();

  const expiresIn = Number(fragment.get("expires_in") ?? 3600);
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: fragment.get("token_type") ?? "bearer",
    expires_in: expiresIn,
    expires_at: Number(fragment.get("expires_at") ?? Math.floor(Date.now() / 1000) + expiresIn),
    user,
  };
  // Имя — как у @supabase/ssr: `sb-<первый сегмент хоста>-auth-token` (127.0.0.1 → sb-127-auth-token).
  const name = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  if (value.length <= CHUNK) return [{ name, value, url: appUrl }];
  const cookies: BrowserCookie[] = [];
  for (let i = 0; i * CHUNK < value.length; i++) {
    cookies.push({ name: `${name}.${i}`, value: value.slice(i * CHUNK, (i + 1) * CHUNK), url: appUrl });
  }
  return cookies;
}
