import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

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

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: APP_SECTIONS,
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
