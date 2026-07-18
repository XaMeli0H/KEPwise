import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Только публичные страницы; /offline — служебная PWA-страница, в индексе не нужна.
export default function sitemap(): MetadataRoute.Sitemap {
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
