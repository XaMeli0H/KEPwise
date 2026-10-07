// Куки места работы: активная локация и метка «Все локации» (07.10).
//
// Ставит их и действие `switchDepot` (файл с «use server»), и route handler
// `/locations/open`. Общий помощник живёт здесь, а не в `actions/depots.ts`:
// экспорт из файла с «use server» стал бы действием, вызываемым из браузера, —
// и любой мог бы поставить себе куку локации в обход проверок.
//
// `store` — что угодно с `set`: `await cookies()` в действии или
// `NextResponse.cookies` в route handler.

import { SCOPE_COOKIE } from "./scope";

export const ACTIVE_ORG_COOKIE = "kepwise-active-org";

/** Год с лишним: через 30 дней тихий возврат в первое депо путал людей. */
const LONG = 60 * 60 * 24 * 400;
/** Провайдеру — 30 дней, как при входе из кабинета. */
const OBSERVER = 60 * 60 * 24 * 30;

type CookieOptions = { httpOnly: boolean; sameSite: "lax"; path: string; maxAge: number };
type CookieWriter = { set(name: string, value: string, options: CookieOptions): unknown };

export function setActiveOrgCookie(store: CookieWriter, orgId: string, observer: boolean): void {
  store.set(ACTIVE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: observer ? OBSERVER : LONG,
  });
}

/** Метка «Все локации» — срок как у куки локации. Решает её всё равно сессия (resolveScope). */
export function setAllScopeCookie(store: CookieWriter): void {
  store.set(SCOPE_COOKIE, "all", { httpOnly: true, sameSite: "lax", path: "/", maxAge: LONG });
}
