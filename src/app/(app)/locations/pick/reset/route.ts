// GET /locations/pick/reset?next=<путь> — снять протухшую метку «Все локации»
// (07.10). Сюда ведёт «Выбери локацию», когда сессия метку не признаёт (депо
// стало одно, сняли право): страница сама куку менять не может (в рендере
// Next это запрещено), а без снятия proxy гонял бы человека по кругу
// proxy → pick. Ровно один лишний переход.
//
// Сессия не нужна: удалить свою же метку и уйти на свой путь безопасно всегда.

import type { NextRequest } from "next/server";
import { scopeTarget, SCOPE_COOKIE } from "@/lib/auth/scope";
import { seeOther } from "@/lib/auth/see-other";

export async function GET(request: NextRequest) {
  const to = scopeTarget(request.nextUrl.searchParams.get("next"), "/tools");
  // Относительный адрес — см. see-other.ts.
  const response = seeOther(to);
  response.cookies.delete(SCOPE_COOKIE);
  return response;
}
