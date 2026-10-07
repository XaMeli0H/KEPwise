// GET /locations/open?org=<депо>&to=<путь> — единственный путь из «Все локации»
// в конкретную локацию (07.10). Строки общих списков, дашборды и кнопки
// «Выбери локацию» ведут сюда ОБЫЧНОЙ ссылкой `<a href>`: GET с побочным
// эффектом не должен попадать под предзагрузку `<Link>` (префетч молча
// переключил бы депо), а полный переход перерисует шапку.
//
// Депо — только из своих (`session.depots`), наблюдатель платформы — 404: в
// чужую фирму он входит из кабинета, с причиной и журналом. Решение — чистая
// функция `resolveLocationsOpen` (под тестом), здесь только ввод-вывод.

import { type NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocationsOpen, SCOPE_COOKIE } from "@/lib/auth/scope";
import { setActiveOrgCookie } from "@/lib/auth/active-org-cookie";

export async function GET(request: NextRequest) {
  const session = await getSessionContext();
  if (!session) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(login, 303);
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

  const response = NextResponse.redirect(new URL(decision.to, request.url), 303);
  // Куки — на самом ответе-переходе: так они точно уходят вместе с ним.
  response.cookies.delete(SCOPE_COOKIE);
  setActiveOrgCookie(response.cookies, decision.orgId, false);
  revalidatePath("/", "layout");
  return response;
}
