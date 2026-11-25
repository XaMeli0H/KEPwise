import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { siteUrl } from "@/lib/site";
import { LOCALES } from "@/lib/i18n/locales";
import { landingAlternates, landingPath } from "@/lib/landing/paths";
import { topicAlternates, topicPath, TOPICS, topicUpdated } from "@/lib/landing/topics";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";

// Только публичные страницы; /offline — служебная PWA-страница, в индексе не нужна.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Админский хост не индексируется: robots там disallow, карта сайта пустая.
  if (isAdminHost(requestHost(await headers()), adminHost())) return [];
  const page = (path: string, priority: number): MetadataRoute.Sitemap[number] => ({
    url: `${siteUrl}${path}`,
    changeFrequency: "monthly",
    priority,
  });

  // Лендинг — шесть языковых адресов, у каждого список всех версий (hreflang в
  // карте сайта, спек 2026-11-24-site-locale-urls). Корня «/» здесь нет: он текста
  // не отдаёт, а перенаправляет на язык посетителя; в hreflang он — `x-default`.
  const languages = Object.fromEntries(
    Object.entries(landingAlternates()).map(([lang, path]) => [lang, `${siteUrl}${path}`]),
  );
  const landing: MetadataRoute.Sitemap = LOCALES.map((locale) => ({
    ...page(landingPath(locale), locale === "de" ? 1 : 0.9),
    alternates: { languages },
  }));

  // Страницы под запросы (спек 2026-11-25-site-topic-pages): у каждой — список её
  // языковых версий и дата сверки текста.
  const topics: MetadataRoute.Sitemap = TOPICS.map((topic) => ({
    ...page(topicPath(topic.locale, topic.slug), 0.8),
    lastModified: topicUpdated(topic),
    alternates: {
      languages: Object.fromEntries(
        Object.entries(topicAlternates(topic.slug)).map(([lang, path]) => [lang, `${siteUrl}${path}`]),
      ),
    },
  }));

  return [
    ...landing,
    ...topics,
    page("/login", 0.8),
    page("/datenschutz", 0.3),
    page("/nutzungsbedingungen", 0.3),
    page("/impressum", 0.3),
    page("/legal/avv", 0.3),
  ];
}
