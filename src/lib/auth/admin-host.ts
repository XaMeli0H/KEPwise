// src/lib/auth/admin-host.ts — правило хоста для кабинета платформы.
//
// Кабинет `/platform` живёт на админском домене (`ADMIN_HOST`, на проде
// admin.kepwise.de); на клиентском хосте он закрыт, а чужой хост получает 404
// на всё, кроме лендинга и юридических страниц. Одна чистая функция для трёх
// мест: proxy (src/proxy.ts), оболочки `(app)/layout` и гарда `requirePlatform`.
//
// Без I/O, кроме `process.env.ADMIN_HOST`. Переменная серверная (в бандл не
// попадает); без неё правило выключено — dev и тесты ведут себя как раньше.

import { LANDING_PATHS } from "@/lib/landing/paths";

export type HostRule = "ok" | "platform-elsewhere" | "not-found";

const KNOWN_CLIENT_HOSTS = new Set(["kepwise.de", "www.kepwise.de"]);

// На чужом хосте отдаём только то, что и так публично: лендинг, юридические
// страницы, PWA-ассеты и OG-картинку. `/login` там не нужен.
const PUBLIC_EXACT = new Set([
  "/",
  // Языковые версии лендинга: «/» с 24.11 только перенаправляет на них.
  ...LANDING_PATHS,
  "/datenschutz",
  "/impressum",
  "/nutzungsbedingungen",
  "/offline",
  "/manifest.webmanifest",
  "/apple-icon",
  "/opengraph-image",
]);
const PUBLIC_PREFIXES = ["/legal/", "/icon-"];

/** Админский хост из окружения (в нижнем регистре) или null — правило выключено. */
export function adminHost(): string | null {
  const value = process.env.ADMIN_HOST?.trim().toLowerCase();
  return value ? value : null;
}

/**
 * Хост к виду для сравнения: нижний регистр, без порта по умолчанию
 * (`:443`/`:80`). Другие порты — часть имени: локально `localhost:3100` и
 * `admin.localhost:3100` различаются именно так.
 */
export function normalizeHost(raw: string | null | undefined): string {
  // x-forwarded-host у прокси может быть списком через запятую — первый и есть клиентский.
  const first = (raw ?? "").split(",")[0].trim().toLowerCase();
  return first.replace(/:(443|80)$/, "");
}

/** Хост запроса: `x-forwarded-host` важнее `host` (за прокси Vercel). */
export function requestHost(headers: { get(name: string): string | null }): string {
  return normalizeHost(headers.get("x-forwarded-host") ?? headers.get("host"));
}

export function isAdminHost(host: string | null | undefined, admin: string | null): boolean {
  if (!admin) return false;
  return normalizeHost(host) === normalizeHost(admin);
}

/** Клиентские хосты: прод, превью Vercel, localhost с любым портом. */
export function isClientHost(host: string): boolean {
  const h = normalizeHost(host);
  if (KNOWN_CLIENT_HOSTS.has(h)) return true;
  if (h.endsWith(".vercel.app")) return true;
  const name = h.replace(/:\d+$/, "");
  return name === "localhost" || name === "127.0.0.1";
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

function isPlatformPath(pathname: string): boolean {
  return pathname === "/platform" || pathname.startsWith("/platform/");
}

/**
 * Что делать с запросом по хосту и пути:
 * - `ok` — пропустить;
 * - `platform-elsewhere` — `/platform/**` на клиентском хосте: страница сама
 *   решает (платформенному — ссылка на кабинет, остальным — 404);
 * - `not-found` — чужой хост вне публичных путей: 404 из middleware.
 */
export function hostRule(host: string | null | undefined, pathname: string, admin: string | null): HostRule {
  if (!admin) return "ok";
  if (isAdminHost(host, admin)) return "ok";
  if (isClientHost(host ?? "")) return isPlatformPath(pathname) ? "platform-elsewhere" : "ok";
  return isPublicPath(pathname) ? "ok" : "not-found";
}

/** Абсолютный адрес на админском хосте или null, если правило выключено. */
export function adminUrl(path: string, admin: string | null = adminHost()): string | null {
  if (!admin) return null;
  const name = admin.replace(/:\d+$/, "");
  const local = name === "localhost" || name.endsWith(".localhost") || name === "127.0.0.1";
  const proto = local ? "http" : "https";
  return `${proto}://${admin}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Куда вести «В кабинет» с данного хоста: на админском — относительный
 * `/platform`, на любом другом — абсолютный адрес кабинета (без `ADMIN_HOST`
 * снова `/platform`).
 */
export function cabinetHref(host: string | null | undefined, admin: string | null = adminHost()): string {
  if (isAdminHost(host, admin)) return "/platform";
  return adminUrl("/platform", admin) ?? "/platform";
}
