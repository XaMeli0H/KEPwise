import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import { CookieNotice } from "@/components/layout/cookie-notice";
import { t, resolveRequestLocale } from "@/lib/i18n/messages";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "KEPwise",
  description: "Smarte Logistik. Bessere Kontrolle.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KEPwise",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#0f172a",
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
      lang="de"
      data-style={style}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased ${
        theme === "dark" ? "dark" : ""
      }`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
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
