import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { siteUrl } from "@/lib/site";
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

  return [
    page("", 1),
    page("/login", 0.8),
    page("/datenschutz", 0.3),
    page("/nutzungsbedingungen", 0.3),
    page("/impressum", 0.3),
    page("/legal/avv", 0.3),
  ];
}
