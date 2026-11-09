// Прод-URL для абсолютных ссылок (metadata, robots, sitemap, JSON-LD, письма).
// Задаётся NEXT_PUBLIC_SITE_URL в Vercel; запасной адрес — прод-домен (с 18.07
// это kepwise.de, старый kepwise.vercel.app лишь отдаёт 308 сюда).
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://kepwise.de";

/** Приложение KEPwise для iPhone в App Store (одобрено 23.10.2026, id из App Store Connect). */
export const APP_STORE_URL = "https://apps.apple.com/app/id6822888608";

/** Публичный репозиторий релизов приложения KEPwise для Windows (сборка — CI по тегу). */
export const DESKTOP_RELEASES_REPO = "XaMeli0H/kepwise-desktop";

/** Установщик из последнего релиза; сайт отдаёт его через /download/windows. */
export const WINDOWS_DOWNLOAD_URL = `https://github.com/${DESKTOP_RELEASES_REPO}/releases/latest/download/KEPwise-Setup-x64.exe`;

/**
 * Разделы приложения, закрытые для краулеров (robots.ts): без сессии все
 * отдают 307 на /login. Каждый каталог `src/app/(app)` обязан быть здесь —
 * сверяет `src/lib/site.test.ts`, иначе новый раздел молча выпадал из списка
 * (ночной прогон 27.09: не хватало десятка разделов с июля).
 */
export const APP_SECTIONS = [
  "/api/",
  "/auth/",
  "/cards",
  "/chat",
  "/complaints",
  "/compliance-management",
  "/daily",
  "/employees",
  "/fleet",
  "/fuel",
  // QR-наклейка «Инвентаря» (/i/<id>). Со слэшем: «/i» без него закрыл бы и
  // /impressum, и иконки /icon-…
  "/i/",
  "/import",
  "/incidents",
  "/inspection",
  "/insurance",
  "/inventory",
  "/kepgeo",
  // «Все локации» (07.10): выбор локации и вход в депо — служебные страницы.
  "/locations",
  "/maintenance",
  "/marktzugang",
  "/not-here",
  "/offline",
  "/platform",
  "/reminders",
  "/reports",
  "/scheduling",
  "/settings",
  "/tools",
  "/tourenplanung",
  "/warenschaden",
  "/workshop",
  "/worktime",
];
