// Метаданные и JSON-LD языковых версий лендинга (спек 2026-11-24-site-locale-urls).
// Отдельно от компонента страницы: чистые функции, проверяются тестом без
// сессии и запросов.

import type { Metadata } from "next";
import { LOCALES, type Locale } from "@/lib/i18n/locales";
import { APP_STORE_URL, siteUrl } from "@/lib/site";
import { landingFor } from "./copy";
import { landingAlternates, landingPath, OG_LOCALE } from "./paths";
import { topicAlternates, topicPath, topicUpdated } from "./topics";
import type { TopicPage } from "./topics/types";

/** Размер картинки карточки — тот же, что отдаёт `src/app/opengraph-image.tsx`. */
const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630 };

/**
 * Метаданные языковой версии: свой canonical, hreflang на все шесть версий и
 * `x-default` на корень.
 *
 * Open Graph задаётся ЦЕЛИКОМ. `openGraph` страницы заменяет объект из layout,
 * а не дополняет его; и картинку из файла `opengraph-image.tsx` Next подмешивает
 * только страницам своего каталога — он лежит в корне, а лендинг с 24.11 живёт
 * в `/de`, `/ru`, …. Без явного `images` ссылка в WhatsApp осталась бы без
 * картинки (находка ревью 24.11).
 */
export function landingMetadata(locale: Locale): Metadata {
  const t = landingFor(locale);
  // OG-title = заголовок hero: при шаринге (WhatsApp) карточка повторяет
  // первое, что человек увидит на странице.
  const ogTitle = `${t.hero.title1} ${t.hero.title2}${t.hero.title2Accent}`;
  const image = { ...OG_IMAGE, alt: `KEPwise — ${ogTitle}` };
  return {
    title: t.meta.title,
    description: t.meta.description,
    alternates: { canonical: landingPath(locale), languages: landingAlternates() },
    openGraph: {
      title: ogTitle,
      description: t.meta.description,
      url: landingPath(locale),
      siteName: "KEPwise",
      locale: OG_LOCALE[locale],
      alternateLocale: LOCALES.filter((l) => l !== locale).map((l) => OG_LOCALE[l]),
      type: "website",
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: t.meta.description,
      images: [image],
    },
  };
}

/**
 * Метаданные немецкой публичной страницы вне лендинга (Impressum, Datenschutz,
 * Nutzungsbedingungen, AVV): canonical и `og:url` — её собственный адрес.
 *
 * Раньше эти страницы наследовали `openGraph` корневого layout с `url: "/"`, то
 * есть карточка юридической страницы называла своим адресом главную; с 24.11
 * корень ещё и перенаправляет (решение владельца №8). Open Graph — целиком, по
 * той же причине, что у `landingMetadata`.
 */
export function publicPageMetadata(page: { title: string; description: string; path: string }): Metadata {
  const image = { ...OG_IMAGE, alt: page.title };
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      title: page.title,
      description: page.description,
      url: page.path,
      siteName: "KEPwise",
      locale: OG_LOCALE.de,
      type: "website",
      images: [image],
    },
    twitter: { card: "summary_large_image", title: page.title, description: page.description, images: [image] },
  };
}

/**
 * Текст для `<script type="application/ld+json">`. Знак «<» уходит как \\u003c:
 * строка `</script>` внутри ответа или описания иначе закрыла бы тег раньше
 * времени. Тексты здесь свои, не пользовательские, но правило дешёвое.
 */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

const JSON_LD_DESCRIPTION_DE =
  "Die App für Subunternehmer in der Paketlogistik: Fuhrpark, Personal, Werkstatt, Tankkarten, Versicherungen und die Eintragung bei der Bundesnetzagentur — mobil und in 6 Sprachen.";

/**
 * Граф сущностей для поисковиков и AI-поиска — его рисует корневой layout на
 * каждой странице. Без адреса/реквизитов — появятся при легализации; без offers
 * у SoftwareApplication — цен нет.
 *
 * На языковой версии лендинга (`landingLocale`) описание продукта и адрес — этой
 * версии: ассистент, читающий польскую страницу, получает польское описание, а
 * не немецкое. На остальных страницах (null) — немецкое, как раньше.
 */
export function siteJsonLd(landingLocale: Locale | null) {
  return {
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
        inLanguage: LOCALES,
        publisher: { "@id": `${siteUrl}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        name: "KEPwise",
        applicationCategory: "BusinessApplication",
        // Web, iPhone/iPad/Mac (App Store) и Windows (/download/windows) - как в блоке
        // devices лендинга. offers нет, пока владелец не назвал цену (docs/OPEN.md, 91).
        operatingSystem: "Web, iOS, iPadOS, macOS, Windows",
        installUrl: APP_STORE_URL,
        downloadUrl: `${siteUrl}/download/windows`,
        description: landingLocale ? landingFor(landingLocale).meta.description : JSON_LD_DESCRIPTION_DE,
        inLanguage: landingLocale ?? "de",
        url: landingLocale ? `${siteUrl}${landingPath(landingLocale)}` : siteUrl,
      },
    ],
  };
}

/**
 * Метаданные страницы под запрос: свой canonical, hreflang только на те языки, где
 * эта тема есть, Open Graph целиком (как у `landingMetadata` — иначе карточка в
 * мессенджере была бы немецкой «KEPwise» с адресом главной).
 */
export function topicMetadata(page: TopicPage): Metadata {
  const path = topicPath(page.locale, page.slug);
  const image = { ...OG_IMAGE, alt: page.h1 };
  return {
    title: page.metaTitle,
    description: page.metaDescription,
    alternates: { canonical: path, languages: topicAlternates(page.slug) },
    openGraph: {
      title: page.h1,
      description: page.metaDescription,
      url: path,
      siteName: "KEPwise",
      locale: OG_LOCALE[page.locale],
      type: "article",
      modifiedTime: topicUpdated(page),
      images: [image],
    },
    twitter: { card: "summary_large_image", title: page.h1, description: page.metaDescription, images: [image] },
  };
}

/** JSON-LD страницы под запрос: `Article` с датой сверки и `FAQPage` из её вопросов. */
export function topicJsonLd(page: TopicPage): Record<string, unknown>[] {
  const url = `${siteUrl}${topicPath(page.locale, page.slug)}`;
  return [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: page.h1,
      description: page.metaDescription,
      inLanguage: page.locale,
      dateModified: topicUpdated(page),
      mainEntityOfPage: url,
      author: { "@id": `${siteUrl}/#organization` },
      publisher: { "@id": `${siteUrl}/#organization` },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      inLanguage: page.locale,
      mainEntity: page.faq.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    },
  ];
}
