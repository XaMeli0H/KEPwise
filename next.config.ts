import type { NextConfig } from "next";

// Маршруты, которые ставят СВОЙ Content-Security-Policy (снимок акта из хранилища,
// фото сотрудника). Общий заголовок из headers() ниже ПЕРЕЗАПИСЫВАЕТ заголовок с тем же
// именем, который ставит сам обработчик: 12.11 на прод-сборке строгий CSP акта до
// браузера не доехал — пришёл общий `frame-ancestors`. Поэтому общий CSP на эти пути
// не ставится вовсе. Новый маршрут со своим CSP — добавить сюда; сторож —
// src/lib/qa/stored-html-served-safely.test.ts.
const OWN_CSP_ROUTES = "fleet/[^/]+/handover-report/|employees/[^/]+/photo";

// Откуда странице можно брать картинки. Всё остальное браузер не загрузит — в том числе
// «пиксель» чужого сервера, вставленный через текст, который ввёл пользователь.
//  • 'self' — public/, /_next/image, свои маршруты (аватары чата, фото, наклейки);
//  • data: и blob: — подписи, QR, эскиз повреждений, предпросмотр выбранного файла;
//  • хранилище Supabase — подписанные ссылки на фото и сканы (адрес из env, как у клиента);
//  • *.apple-mapkit.com — плитки карты и спутника (MapKit JS);
//  • cdn.imagin.studio — картинка модели машины (только при NEXT_PUBLIC_VEHICLE_IMAGE_KEY).
// Новый внешний источник картинок — добавить сюда, иначе на проде будет пустое место без
// ошибки на экране (в консоли — «Refused to load the image»). Сторож —
// src/lib/qa/csp-img-src.test.ts.
function supabaseOrigin(): string | null {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return null;
  }
}
const IMG_SRC = ["'self'", "data:", "blob:", supabaseOrigin(), "https://*.apple-mapkit.com", "https://cdn.imagin.studio"]
  .filter(Boolean)
  .join(" ");
// Полный CSP (script-src и др.) отложен: OPEN.md, вопрос 65 (к).
const SITE_CSP = `frame-ancestors 'self'; img-src ${IMG_SRC}`;

const nextConfig: NextConfig = {
  // Next 16.3 при `next dev` под ИИ-агентом переписывает блок
  // <!-- BEGIN:nextjs-agent-rules --> в AGENTS.md своим текстом (upsert,
  // node_modules/next/dist/server/lib/generate-agent-files.js). AGENTS.md —
  // конвенции проекта, их правят люди и агенты по делу; фреймворк их трогать
  // не должен. Блок остаётся в файле как есть. Сторож — src/lib/qa/agent-rules.test.ts.
  agentRules: false,
  // Шрифты отчётов читаются с диска (src/lib/reports/render/fonts.ts, process.cwd()).
  // Трассировка их не видит — путь собирается строкой, поэтому явно кладём в функцию
  // маршрута досье. Проверка: .next/server/app/api/reports/vehicle-dossier/route.js.nft.json.
  outputFileTracingIncludes: {
    "/api/reports/vehicle-dossier": ["./src/lib/reports/render/fonts/*.ttf"],
    "/api/reports/employee-dossier": ["./src/lib/reports/render/fonts/*.ttf"],
    // Personalfragebogen рисуется тем же Noto Sans (react-pdf, свой документ).
    "/api/reports/personalfragebogen": ["./src/lib/reports/render/fonts/*.ttf"],
    // Nachweis инструктажа: react-pdf и шапки приложений со сканами (pdf-lib
    // читает тот же Noto Sans с диска).
    "/api/reports/briefing": ["./src/lib/reports/render/fonts/*.ttf"],
    // PNG наклейки на ленту: номер — контурами глифов Noto Sans (inventory/tape-png.ts).
    "/api/inventory/labels/png": ["./src/lib/reports/render/fonts/*.ttf"],
    // Unfallbericht собирается server action'ом со страницы карточки ДТП —
    // шрифты обязаны попасть в её бандл, иначе на Vercel PDF упадёт на
    // Font.register («ENOENT»), а локально соберётся: cwd там настоящий.
    "/incidents/accidents/[id]": ["./src/lib/reports/render/fonts/*.ttf"],
    // PDF итога месяца аудита топлива — тоже server action со страницы месяца («Закрыть месяц» и
    // «Собрать итог» шлют его владельцам вложением): те же шрифты в бандл страницы явно.
    "/fuel/audit/[month]": ["./src/lib/reports/render/fonts/*.ttf"],
    // Счёт Hoyer читает pdfjs, а он в Node поднимает СВОЙ воркер отдельным
    // динамическим импортом. Трассировка видит только `pdf.mjs` (проверено:
    // .next/server/app/(app)/fuel/transactions/page.js.nft.json), поэтому в
    // лямбде воркера не было вовсе: локально файл разбирался целиком, а на
    // проде человек получал «в PDF нет текста — это скан» на настоящем счёте
    // (23.09, счёт D926382 из портала). Кладём воркер и таблицы шрифтов явно.
    "/fuel/transactions": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/standard_fonts/**",
      "./node_modules/pdfjs-dist/cmaps/**",
    ],
    "/fuel/transactions/import": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/standard_fonts/**",
      "./node_modules/pdfjs-dist/cmaps/**",
    ],
  },
  // pdfjs грузится только на сервере и не должен проходить через бандлер:
  // legacy-сборка обращается к node:fs и к своим воркерам.
  serverExternalPackages: ["pdfjs-dist"],
  experimental: {
    // Keep visited route segments warm in the client Router Cache, so navigating
    // back to a section within the window is instant (no server round-trip).
    // Writes still bust it via revalidatePath() in the server actions, so data
    // stays fresh after add/edit/delete.
    staleTimes: { dynamic: 30, static: 180 },
    // Кэш Turbopack для `next build` выключен: на Vercel он дважды отдал в прод СТАРЫЙ CSS
    // при зелёном деплое (07.10 — стрелка «назад»; 12.10, v0.70.0 — фото водителя на карте
    // KEPgeo растянулось на пол-экрана, без стилей остались колонка настроек и окно
    // «Что нового»). Сборка дольше на минуты, зато стили всегда от этого коммита.
    turbopackFileSystemCacheForBuild: false,
    // 2mb — потолок тела ЛЮБОГО server action, и файл в нём не пройдёт: фото с
    // телефона весит 2–6 МБ, скан PDF — до 15 МБ. Поэтому файлы браузер кладёт
    // в Storage сам, а действие получает только путь и сверяет его: общий
    // загрузчик `src/lib/storage/direct-upload.ts` + `DirectUploadForm`,
    // серверная сверка — `assertUploadedObject`. Бланки платформы (до 20 МБ) —
    // по подписанной ссылке (/api/platform/briefing-templates): у маршрута тело
    // тоже ограничено, на Vercel 4,5 МБ. Лимит не поднимать ради файла — он
    // общий для всего приложения.
    serverActions: { bodySizeLimit: "2mb" },
  },
  images: {
    // Скриншоты лендинга носят версию пересъёмки в query (?v=…) — cache-buster
    // против залипших кэшей. next/image требует явно разрешить локальные URL
    // с query через localPatterns (search опущен = любой query допустим).
    localPatterns: [{ pathname: "/screenshots/**" }],
  },
  async headers() {
    return [
      {
        // Baseline security headers for every response. A full CSP (script-src
        // etc.) is deferred: Turnstile/Supabase/Next inline scripts need careful
        // allowlisting; frame-ancestors blocks clickjacking, img-src (SITE_CSP above)
        // limits where images may come from.
        // 'self' (not 'none') so the app can frame its OWN pages — e.g. the
        // damage-report preview iframe — while still blocking cross-origin
        // framing (clickjacking needs a THIRD-party origin). Multiple CSP
        // headers intersect, so a route can't loosen 'none' locally; it must be
        // 'self' here.
        source: "/:path*",
        headers: [
          // На кастомном домене Vercel ставит только max-age; includeSubDomains
          // и preload задаём сами (www тоже на Vercel — HTTPS гарантирован).
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            // geolocation=(self): место ДТП снимается GPS телефона на экране
            // «на месте» (/incidents/accidents/new). Пустые скобки запрещали
            // геолокацию всему домену, и отказ браузера выглядел бы как отказ
            // человека — без единой ошибки на экране. Камера и микрофон закрыты.
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
        ],
      },
      {
        // Общий CSP — всем, кроме маршрутов со своим (см. OWN_CSP_ROUTES вверху файла).
        source: `/((?!${OWN_CSP_ROUTES}).*)`,
        headers: [{ key: "Content-Security-Policy", value: SITE_CSP }],
      },
      {
        // Картинки из public/, которые меняются только под новым именем или с новым
        // `?v=` (логотипы марок, значки PWA, эскиз повреждений): год в кэше браузера.
        // По умолчанию Next отдаёт public/ с max-age=0, и телефон перед каждым показом
        // переспрашивал сервер по каждому логотипу — значки «вплывали» (25.10).
        source: "/:prefix(brand|icons)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/damage-sketch.:ext(svg|png)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
