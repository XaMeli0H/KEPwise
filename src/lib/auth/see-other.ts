// 303 на путь своего же сайта — с ОТНОСИТЕЛЬНЫМ адресом (07.10, «Все локации»).
//
// `NextResponse.redirect(new URL(to, request.url))` под `next start` берёт хост
// сервера (localhost), а не тот, по которому пришёл человек: с телефона по адресу
// в сети или с 127.0.0.1 переход уводил на localhost — без сессии, на вход.
// Относительный `Location` браузер разрешает от адреса, где он сейчас.
import { NextResponse } from "next/server";

const SAME = "http://same-origin.invalid";

/**
 * `to` — уже проверенный путь своего сайта (`safeNextPath`/`scopeTarget`). Второй
 * слой на случай, если проверка пропустит обход: адрес, который после разбора ушёл
 * на другой хост или начинается с `//` / `/\` (браузер прочтёт его как чужой хост),
 * схлопываем в корень `/` — свой сайт, а не отказ: человек всё равно попадёт к себе.
 */
export function seeOther(to: string): NextResponse {
  // Через URL — ради процент-кодировки: «ș» из поиска в заголовок как есть не встанет.
  const u = new URL(to, SAME);
  const path = u.pathname + u.search + u.hash;
  const location = u.origin !== SAME || path.startsWith("//") || path.startsWith("/\\") ? "/" : path;
  return new NextResponse(null, { status: 303, headers: { location } });
}
