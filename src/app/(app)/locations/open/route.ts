// GET /locations/open?org=<депо>&to=<путь> — единственный путь из «Все локации»
// в конкретную локацию (07.10). Строки общих списков, дашборды и кнопки
// «Выбери локацию» ведут сюда ОБЫЧНОЙ ссылкой `<a href>`: GET с побочным
// эффектом не должен попадать под предзагрузку `<Link>` (префетч молча
// переключил бы депо), а полный переход перерисует шапку.
//
// Депо — только из своих (`session.depots`), наблюдатель платформы — 404: в
// чужую фирму он входит из кабинета, с причиной и журналом. Решение — чистая
// функция `resolveLocationsOpen` (под тестом), здесь только ввод-вывод.
//
// Межсайтовый переход (08.10, SG2): GET меняет состояние, а куки `lax` уходят и
// с чужого сайта при переходе верхнего уровня — ссылка на чужой странице молча
// переключила бы человеку локацию. Браузер помечает такой запрос заголовком
// `Sec-Fetch-Site: cross-site`; тогда куки не трогаем: в общем режиме — на
// «Выбери локацию» с тем же путём (выбор там — уже свой переход), в обычном — на
// тот же путь в текущей локации. Свой сайт, адресная строка (`none`) и старые
// браузеры без заголовка — как раньше.

import { type NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { isAllScope, pickHref, resolveLocationsOpen, SCOPE_COOKIE } from "@/lib/auth/scope";
import { setActiveOrgCookie } from "@/lib/auth/active-org-cookie";
import { seeOther } from "@/lib/auth/see-other";

export async function GET(request: NextRequest) {
  const session = await getSessionContext();
  if (!session) {
    const next = encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search);
    return seeOther(`/login?next=${next}`);
  }
  const params = request.nextUrl.searchParams;
  const decision = resolveLocationsOpen({
    depotIds: session.depots.map((d) => d.id),
    observer: session.observerMode,
    org: params.get("org"),
    to: params.get("to"),
    home: homePath(session),
  });
  // С телом и типом: пустой ответ без Content-Type браузер принимает за скачивание.
  if (!decision.ok) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return seeOther(isAllScope(session) ? pickHref(decision.to) : decision.to);
  }

  const response = seeOther(decision.to);
  // Куки — на самом ответе-переходе: так они точно уходят вместе с ним.
  response.cookies.delete(SCOPE_COOKIE);
  setActiveOrgCookie(response.cookies, decision.orgId, false);
  revalidatePath("/", "layout");
  return response;
}
