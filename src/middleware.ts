import { type NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

const PUBLIC_PATHS = [
  // Лендинг: «/» публичный (точное совпадение — startsWith даёт лишь "//…").
  // Вошедших он тоже показывает: с 10.09 автоматического ухода в /fleet нет.
  "/",
  "/login",
  "/auth/callback",
  // Ссылка из письма сброса пароля (сессию ставит сама страница).
  "/auth/reset",
  // Юридические страницы — доступны без входа (ссылки с формы логина).
  "/datenschutz",
  "/impressum",
  "/legal",
  "/nutzungsbedingungen",
  // PWA assets must be reachable without a session (SW precache at install,
  // browser manifest/icon fetches).
  "/offline",
  "/manifest.webmanifest",
  "/icon-192",
  "/icon-512",
  "/icon-maskable",
  "/apple-icon",
  // OG-превью для мессенджеров/соцсетей — краулеры ходят без сессии.
  "/opengraph-image",
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  const { response, userId, authError } = await updateSession(request);

  // Строгое совпадение по границе сегмента: `/login` и `/login/2fa` — публичны,
  // но `/loginXXX` (случайный/вредоносный префикс) — НЕТ. Иначе будущий защищённый
  // роут под таким префиксом молча стал бы публичным.
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return response;
  }

  // Сессию уже проверил updateSession — второго похода в Auth нет (12.09: два
  // вызова на каждый из ~12 запросов страницы = 24 вызова GoTrue, и при 5+
  // людях онлайн он отвечал по секунде). Ошибка Auth — не «нет сессии»:
  // пропускаем, страница перепроверит через getSessionContext и сама уведёт
  // на /login; иначе пик нагрузки выбрасывал бы всех на форму входа.
  if (!userId && !authError) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
