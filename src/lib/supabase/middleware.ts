import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Обновляет куки сессии и отдаёт id пользователя — ОДНИМ обращением к Auth.
 *
 * `getClaims()` сначала делает `getSession()` (обновляет протухший access token
 * по refresh token и через `setAll` кладёт новые куки в ответ), затем проверяет
 * подпись. С асимметричным ключом проекта (ES256, Dashboard → JWT Signing Keys)
 * проверка локальная, без сети; с унаследованным HS256 библиотека сама
 * откатывается на `getUser()` — один сетевой вызов, не два.
 *
 * До 12.09 middleware звал GoTrue дважды на каждый из ~12 запросов одной
 * страницы (HTML + префетчи вкладок) — 24 вызова на страницу, и при 5+ людях
 * онлайн GoTrue отвечал по секунде и падал в 500.
 *
 * Мгновенный отзыв доступа (уволенный, отключённый провайдер) держится на
 * сетевом `getUser()` в `getSessionContext` — туда `getClaims` не переносить.
 */
export async function updateSession(
  request: NextRequest,
): Promise<{ response: NextResponse; userId: string | null; authError: boolean }> {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Нет сессии → { data: null, error: null }. Ошибка Auth (GoTrue 500 под
  // нагрузкой, сеть, невалидный refresh token) → { data: null, error } — это
  // НЕ «выйти»: middleware пропускает, страница перепроверит через
  // getSessionContext → getUser и сама уведёт на /login, если сессии правда нет.
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? null;

  return { response: supabaseResponse, userId, authError: Boolean(error) };
}
