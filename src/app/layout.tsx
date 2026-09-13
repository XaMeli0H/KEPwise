import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import { CookieNotice } from "@/components/layout/cookie-notice";
import { t, resolveRequestLocale } from "@/lib/i18n/messages";
import { siteUrl } from "@/lib/site";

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

// Граф сущностей для поисковиков и AI-поиска. Без адреса/реквизитов —
// появятся при легализации; без offers у SoftwareApplication — цен нет.
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "KEPwise",
      url: siteUrl,
      logo: `${siteUrl}/icon-512`,
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      name: "KEPwise",
      url: siteUrl,
      publisher: { "@id": `${siteUrl}/#organization` },
    },
    {
      "@type": "SoftwareApplication",
      name: "KEPwise",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description:
        "Die App für Subunternehmer in der Paketlogistik: Fuhrpark, Personal, Werkstatt, Tankkarten, Versicherungen und die Eintragung bei der Bundesnetzagentur — mobil und in 6 Sprachen.",
      url: siteUrl,
    },
  ],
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
  // Theme + style from cookies for flash-free first paint. Standard default =
  // dark theme + black glass; an explicit prior choice (liquid/classic) wins.
  const store = await cookies();
  const theme = store.get("kepwise-theme")?.value === "light" ? "light" : "dark";
  const styleCookie = store.get("kepwise-style2")?.value;
  const style =
    styleCookie === "liquid" || styleCookie === "classic" ? styleCookie : "liquid_black";

  // Локаль для cookie-баннера (профиля может ещё не быть — cookie/браузер)
  const locale = resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });

  return (
    <html
      lang={locale}
      data-style={style}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased ${
        theme === "dark" ? "dark" : ""
      }`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <ServiceWorkerRegistrar />
        {children}
        <CookieNotice
          text={t(locale, "cookieNotice")}
          linkLabel={t(locale, "privacyShort")}
          detailsLabel={t(locale, "cookieDetails")}
          okLabel={t(locale, "cookieOk")}
        />
      </body>
    </html>
  );
}
