import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import { NativeLinks } from "@/components/native/native-links";
import { NativeSplash } from "@/components/native/native-splash";
import { NativeKeyboard } from "@/components/native/native-keyboard";
import { CookieNotice } from "@/components/layout/cookie-notice";
import { HistoryLedger } from "@/components/layout/history-ledger";
import { t, resolveRequestLocale } from "@/lib/i18n/messages";
import { siteUrl } from "@/lib/site";
import { jsonLdHtml, siteJsonLd } from "@/lib/landing/metadata";
import { LANDING_LOCALE_HEADER, landingLocaleFromHeader } from "@/lib/landing/paths";
import {
  APPEARANCE_SCRIPT,
  LEGACY_STYLE_COOKIE,
  LEGACY_THEME_COOKIE,
  LOOK_COOKIE,
  resolveLook,
  styleAttr,
} from "@/lib/appearance/look";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "KEPwise",
  description: "Schluss mit dem Chaos: Fuhrpark, Fahrer und Touren — alles in einer App.",
  // Наследуется страницами без собственного canonical; страницы с дублями
  // от query-параметров (/login?next=…) задают свой в page-level metadata.
  alternates: { canonical: "/" },
  // Search Console: токен задаётся в Vercel env (GOOGLE_SITE_VERIFICATION),
  // без него тег просто не рендерится.
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
  openGraph: {
    title: "KEPwise",
    description: "Schluss mit dem Chaos: Fuhrpark, Fahrer und Touren — alles in einer App.",
    url: "/",
    siteName: "KEPwise",
    locale: "de_DE",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "KEPwise",
    description: "Schluss mit dem Chaos: Fuhrpark, Fahrer und Touren — alles in einer App.",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KEPwise",
  },
  // Иконки поставки 13.09 (public/icons): SVG-favicon для браузеров, PNG — запас.
  icons: {
    icon: [
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f1b35",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Оформление (244): кука `kw-look` — кэш первой отрисовки, без запроса к базе
  // на каждой странице (профиль сверяет оболочка — AppearanceSync). Класс `dark`
  // сервер НЕ ставит: тему телефона знает только браузер, и ставит его скрипт в
  // <head> до первой отрисовки (Р4) — иначе React стирал бы его при router.refresh.
  const store = await cookies();
  const { look } = resolveLook({
    look: store.get(LOOK_COOKIE)?.value,
    legacyTheme: store.get(LEGACY_THEME_COOKIE)?.value,
    legacyStyle: store.get(LEGACY_STYLE_COOKIE)?.value,
  });

  // Язык страницы для `<html lang>` и cookie-баннера. На языковой версии лендинга
  // его задаёт адрес (заголовок от proxy.ts): поисковик приходит без куки и без
  // языка браузера, и русская страница иначе была бы помечена lang="de". На
  // остальных страницах — как раньше: профиля может ещё не быть, cookie/браузер.
  const requestHeaders = await headers();
  const landingLocale = landingLocaleFromHeader(requestHeaders.get(LANDING_LOCALE_HEADER));
  const locale =
    landingLocale ??
    resolveRequestLocale({
      cookieLocale: store.get("kepwise-locale")?.value,
      acceptLanguage: requestHeaders.get("accept-language"),
    });

  return (
    <html
      lang={locale}
      data-style={styleAttr(look)}
      data-look-mode={look.mode}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // Класс `dark` добавляет скрипт ниже до гидратации — расхождение ожидаемое.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(siteJsonLd(landingLocale)) }}
        />
        <ServiceWorkerRegistrar />
        {/* В приложении KEPwise ссылки «в новой вкладке» открываются на месте или через
            «Поделиться», а не в Safari без сессии (25.10). Вне приложения — ничего. */}
        <NativeLinks />
        <NativeSplash />
        <NativeKeyboard />
        {/* Книга истории вкладки для «назад» без Navigation API (WebKit до iOS 26.2) — первой,
            чтобы её обёртки истории встали раньше эффектов страниц. */}
        <HistoryLedger />
        {children}
        <CookieNotice
          text={t(locale, "cookieNotice")}
          linkLabel={t(locale, "privacyShort")}
          detailsLabel={t(locale, "cookieDetails")}
          okLabel={t(locale, "cookieOk")}
        />
        {/* Скорость у настоящих людей (Vercel Speed Insights): без cookies, без личных данных. */}
        <SpeedInsights />
      </body>
    </html>
  );
}
