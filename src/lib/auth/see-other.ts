// 303 на путь своего же сайта — с ОТНОСИТЕЛЬНЫМ адресом (07.10, «Все локации»).
//
// `NextResponse.redirect(new URL(to, request.url))` под `next start` берёт хост
// сервера (localhost), а не тот, по которому пришёл человек: с телефона по адресу
// в сети или с 127.0.0.1 переход уводил на localhost — без сессии, на вход.
// Относительный `Location` браузер разрешает от адреса, где он сейчас.
import { NextResponse } from "next/server";

/** `to` — уже проверенный путь своего сайта (`safeNextPath`/`scopeTarget`). */
export function seeOther(to: string): NextResponse {
  // Через URL — ради процент-кодировки: «ș» из поиска в заголовок как есть не встанет.
  const u = new URL(to, "http://same-origin.invalid");
  return new NextResponse(null, { status: 303, headers: { location: u.pathname + u.search + u.hash } });
}
