// src/lib/supabase/timed-fetch.ts — таймаут на проверку входа (10.10).
//
// Каждая страница начинает с `getUser()` — сетевого вопроса к серверу
// авторизации (readAuthState в auth/session.ts). Ответ обычно 20–50 мс, но 12.09
// под нагрузкой он отвечал по секунде и падал, а у fetch таймаута нет: повисни
// он — страница ждёт до лимита функции, человек смотрит на логотип.
//
// Таймаут ставим ТОЛЬКО на `GET /auth/v1/user`. Оборванный getUser даёт ошибку
// «не ответил», и readAuthState уходит на запасной путь — локальную проверку
// подписи JWT (getClaims): человек продолжает работать.
//
// На запросы к данным (/rest/v1) таймаут нарочно НЕ ставим: оборванный запрос
// supabase-js отдаёт как `{ error }`, а экраны часто читают `data ?? []` — вместо
// зависания человек увидел бы пустой список, то есть неправду. Долгий SQL база
// обрывает сама (statement_timeout роли authenticated), а зависший экран лечит
// сторож в браузере (components/layout/loading-watchdog.tsx). Обновление токена
// (/auth/v1/token) тоже не трогаем: оборвать ротацию — потерять новый токен.

export const AUTH_USER_TIMEOUT_MS = 5_000;

/** Этот запрос — проверка входа `GET …/auth/v1/user`. */
export function isAuthUserCheck(url: string, method: string | undefined): boolean {
  if ((method ?? "GET").toUpperCase() !== "GET") return false;
  try {
    return new URL(url).pathname.endsWith("/auth/v1/user");
  } catch {
    return false;
  }
}

/** fetch для серверного клиента Supabase: проверке входа — свой таймаут. */
export function makeTimedFetch(timeoutMs = AUTH_USER_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : undefined);
    if (!isAuthUserCheck(url, method)) return fetch(input, init);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetch(input, { ...init, signal });
  };
}

export const timedFetch = makeTimedFetch();
