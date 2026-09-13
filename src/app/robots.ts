import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { siteUrl } from "@/lib/site";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";

// Приложенческие разделы краулерам не нужны (все отдают 307 на /login без сессии).
// AI-боты (GPTBot, ClaudeBot, PerplexityBot и т.п.) сознательно не ограничены:
// публичный контент — логин и юр. страницы (решение 2026-07-18).
const APP_SECTIONS = [
  "/api/",
  "/auth/",
  "/complaints",
  "/employees",
  "/fleet",
  "/fuel",
  "/import",
  "/inspection",
  "/maintenance",
  "/marktzugang",
  "/offline",
  "/platform",
  "/reminders",
  "/scheduling",
  "/settings",
];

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
