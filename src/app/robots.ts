import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { APP_SECTIONS, siteUrl } from "@/lib/site";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";

// Приложенческие разделы краулерам не нужны (все отдают 307 на /login без сессии):
// список — APP_SECTIONS в `@/lib/site`, полноту сверяет site.test.ts.
// AI-боты (GPTBot, ClaudeBot, PerplexityBot и т.п.) сознательно не ограничены:
// публичный контент — логин и юр. страницы (решение 2026-07-18).

export default async function robots(): Promise<MetadataRoute.Robots> {
  // Админский хост целиком закрыт для краулеров, без sitemap: кабинет — не сайт.
  if (isAdminHost(requestHost(await headers()), adminHost())) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: APP_SECTIONS,
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
