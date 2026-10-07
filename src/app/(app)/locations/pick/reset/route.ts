// GET /locations/pick/reset?next=<путь> — снять протухшую метку «Все локации»
// (07.10). Сюда ведёт «Выбери локацию», когда сессия метку не признаёт (депо
// стало одно, сняли право): страница сама куку менять не может (в рендере
// Next это запрещено), а без снятия proxy гонял бы человека по кругу
// proxy → pick. Ровно один лишний переход.
//
// Сессия не нужна: удалить свою же метку и уйти на свой путь безопасно всегда.

import { type NextRequest, NextResponse } from "next/server";
import { scopeTarget, SCOPE_COOKIE } from "@/lib/auth/scope";

export async function GET(request: NextRequest) {
  const to = scopeTarget(request.nextUrl.searchParams.get("next"), "/tools");
  const response = NextResponse.redirect(new URL(to, request.url), 303);
  response.cookies.delete(SCOPE_COOKIE);
  return response;
}
