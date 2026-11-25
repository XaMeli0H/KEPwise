import { type NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { adminHost, hostRule, requestHost } from "@/lib/auth/admin-host";
import { allScopePathAllowed, pickHref, SCOPE_COOKIE } from "@/lib/auth/scope";
import {
  LANDING_LOCALE_HEADER,
  LANDING_PATHS,
  landingLocaleOf,
  landingRedirectPath,
} from "@/lib/landing/paths";

const PUBLIC_PATHS = [
  // Лендинг: «/» публичный (точное совпадение — startsWith даёт лишь "//…").
  // Вошедших он тоже показывает: с 10.09 автоматического ухода в /fleet нет.
  // С 24.11 «/» текста не отдаёт — перенаправляет на языковой адрес (ниже).
  "/",
  // Шесть языковых версий лендинга (/de, /ru, …) и будущие страницы под ними.
  ...LANDING_PATHS,
  "/login",
  "/auth/callback",
  // Ссылка из письма сброса пароля (сессию ставит сама страница).
  "/auth/reset",
  // Ссылка из письма смены почты входа: открывают и на другом устройстве, без сессии.
  "/auth/email-change",
  // Не-платформенная сессия на админском хосте: «приложение на kepwise.de» + выход.
  "/not-here",
  // Юридические страницы — доступны без входа (ссылки с формы логина).
  "/datenschutz",
  "/impressum",
  "/legal",
  "/nutzungsbedingungen",
  // «Скачать для Windows» — редирект на установщик, без входа (кнопка лендинга).
  "/download",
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

  // Язык адреса — корневому layout (`<html lang>`, плашка про куки, JSON-LD) и
  // странице «не найдено»: пути они не знают. Заголовок ЗАПРОСА ставим до
  // updateSession — тот строит ответ из `request`, и позже выставленное до layout
  // не доедет. Присланное снаружи значение стираем: язык задаёт только адрес.
  // Делается ДО раннего выхода ниже: адрес с точкой («/de/thema.» — точка,
  // прилипшая к вставленной ссылке, или «/de/wp-login.php») рисует тот же layout
  // и ту же 404, и без заголовка она вела бы гостя сайта «в автопарк», то есть на
  // форму входа (проверка безопасности 25.11).
  const spoofedLocale = request.headers.has(LANDING_LOCALE_HEADER);
  request.headers.delete(LANDING_LOCALE_HEADER);
  const landingLocale = landingLocaleOf(pathname);
  if (landingLocale) request.headers.set(LANDING_LOCALE_HEADER, landingLocale);

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.includes(".")
  ) {
    // `{ request }` — только когда заголовок языка надо донести или стереть: так
    // обычный запрос к /api и к файлам идёт как раньше, без лишних заголовков.
    return landingLocale || spoofedLocale ? NextResponse.next({ request }) : NextResponse.next();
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

  // Корень сайта — только перенаправление на язык посетителя: кука → язык
  // браузера → немецкий (решения владельца №2 и №3 от 24.11, спек
  // 2026-11-24-site-locale-urls). Текст живёт на шести языковых адресах, которые
  // не перенаправляют никогда, — иначе поисковик без куки и без языка браузера
  // видел бы одну немецкую версию. 307, а не 308: цель зависит от посетителя.
  // До похода в Auth: гостю с главной сессия не нужна.
  if (pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
    const target = request.nextUrl.clone();
    target.pathname = landingRedirectPath({
      cookieLocale: request.cookies.get("kepwise-locale")?.value,
      acceptLanguage: request.headers.get("accept-language"),
    });
    const redirect = NextResponse.redirect(target, 307);
    redirect.headers.set("Vary", "Accept-Language, Cookie");
    // Ответ зависит от посетителя и храниться не должен нигде. Сегодня 307 без срока
    // годности и так не кэшируют, но защита была неявной: замена кода на 308 сделала
    // бы редирект на «/ru» общим — и его получили бы немец и поисковик.
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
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
    // Query остаётся в `next`, а не на /login: тап по пуш-уведомлению с протухшей
    // сессией должен после входа вернуть в /chat?company=… целиком.
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(loginUrl);
  }

  // «Все локации» (07.10), первый слой защиты: в общем режиме открыты только
  // страницы, которые умеют читать по всем депо или от депо не зависят
  // (`allScopePathAllowed`); остальное — на «Выбери локацию» с возвратом сюда же
  // (путь с query). Только GET/HEAD: запись (server actions — POST) держит
  // второй слой, гарды прав в сессии. Принимает ли сессия куку (депо больше
  // одного, права), proxy не знает — это решает /locations/pick и, если метка
  // протухла, снимает её через /locations/pick/reset.
  if (
    request.cookies.get(SCOPE_COOKIE)?.value === "all" &&
    (request.method === "GET" || request.method === "HEAD") &&
    !allScopePathAllowed(pathname)
  ) {
    const redirect = NextResponse.redirect(new URL(pickHref(pathname + request.nextUrl.search), request.url));
    // Обновлённые updateSession куки сессии (новый refresh token) едут и в этом
    // ответе — иначе браузер остался бы со старым, уже погашенным токеном.
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
