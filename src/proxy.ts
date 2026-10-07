import { type NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { adminHost, hostRule, requestHost } from "@/lib/auth/admin-host";

const PUBLIC_PATHS = [
  // Лендинг: «/» публичный (точное совпадение — startsWith даёт лишь "//…").
  // Вошедших он тоже показывает: с 10.09 автоматического ухода в /fleet нет.
  "/",
  "/login",
  "/auth/callback",
  // Ссылка из письма сброса пароля (сессию ставит сама страница).
  "/auth/reset",
  // Не-платформенная сессия на админском хосте: «приложение на kepwise.de» + выход.
  "/not-here",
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

// Next 16: соглашение `middleware` устарело и переименовано в `proxy` (ночной
// аудит 27.09, L12). Proxy всегда работает на Node.js-рантайме — edge-only API
// здесь нет, `runtime` в этом файле задавать нельзя (Next бросит ошибку).
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  // Правило хоста (спек 2026-09-13-admin-domain-analytics): чужой хост вне
  // лендинга и юридических страниц — 404 до любого похода в Auth.
  // `platform-elsewhere` (кабинет на клиентском хосте) решает сама страница:
  // платформенному — ссылка на кабинет, остальным — 404. Без ADMIN_HOST всё «ok».
  if (hostRule(requestHost(request.headers), pathname, adminHost()) === "not-found") {
    return new NextResponse(null, { status: 404 });
  }

  // Короткая ссылка QR-наклейки (235): камера читает `HTTPS://KEPWISE.DE/I/<КОД>`
  // заглавными, браузер приводит к нижнему регистру схему и хост, но не путь.
  // Уводим на `/i/<КОД>` до похода в Auth: без входа дальше сработает обычный
  // уход на /login?next=/i/<КОД>. Не в `redirects` next.config: там source
  // сравнивается без учёта регистра (experimental.caseSensitiveRoutes выключен),
  // и `/I/:code` совпал бы с самим `/i/<код>` — бесконечный редирект.
  if (pathname.startsWith("/I/")) {
    const target = request.nextUrl.clone();
    target.pathname = `/i/${pathname.slice(3)}`;
    return NextResponse.redirect(target, 308);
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
