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

  const response = await updateSession(request);

  // Строгое совпадение по границе сегмента: `/login` и `/login/2fa` — публичны,
  // но `/loginXXX` (случайный/вредоносный префикс) — НЕТ. Иначе будущий защищённый
  // роут под таким префиксом молча стал бы публичным.
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return response;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return response;
  }

  const { createServerClient } = await import("@supabase/ssr");
  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll() {},
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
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
