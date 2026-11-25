// Реестр страниц под запросы (спек 2026-11-25-site-topic-pages). Новая страница —
// файл с текстом в `<язык>/` и строка здесь; маршрут, карта сайта, hreflang, ссылки
// с главной и сторожа берут её отсюда сами.

import { landingPath } from "@/lib/landing/paths";
import { arbeitszeiterfassungMindestlohnDe } from "./de/arbeitszeiterfassung-mindestlohn-paketzusteller";
import { eintragungBundesnetzagenturDe } from "./de/eintragung-bundesnetzagentur";
import { fahrzeuguebergabeprotokollDe } from "./de/fahrzeuguebergabeprotokoll";
import { fuhrparkverwaltungOhneExcelDe } from "./de/fuhrparkverwaltung-ohne-excel";
import { latestCheck } from "./legal-facts";
import { eintragungBundesnetzagenturPl } from "./pl/eintragung-bundesnetzagentur";
import { fahrzeuguebergabeprotokollPl } from "./pl/fahrzeuguebergabeprotokoll";
import { eintragungBundesnetzagenturRo } from "./ro/eintragung-bundesnetzagentur";
import { fahrzeuguebergabeprotokollRo } from "./ro/fahrzeuguebergabeprotokoll";
import { eintragungBundesnetzagenturRu } from "./ru/eintragung-bundesnetzagentur";
import { fahrzeuguebergabeprotokollRu } from "./ru/fahrzeuguebergabeprotokoll";
import { eintragungBundesnetzagenturTr } from "./tr/eintragung-bundesnetzagentur";
import { fahrzeuguebergabeprotokollTr } from "./tr/fahrzeuguebergabeprotokoll";
import type { TopicLocale, TopicPage, TopicSlug } from "./types";

/** Порядок здесь — порядок ссылок на главной и в «Weitere Themen». */
export const TOPICS: TopicPage[] = [
  eintragungBundesnetzagenturDe,
  fahrzeuguebergabeprotokollDe,
  arbeitszeiterfassungMindestlohnDe,
  fuhrparkverwaltungOhneExcelDe,
  eintragungBundesnetzagenturRu,
  fahrzeuguebergabeprotokollRu,
  eintragungBundesnetzagenturRo,
  fahrzeuguebergabeprotokollRo,
  eintragungBundesnetzagenturTr,
  fahrzeuguebergabeprotokollTr,
  eintragungBundesnetzagenturPl,
  fahrzeuguebergabeprotokollPl,
];

export function topicFor(locale: string, slug: string): TopicPage | null {
  return TOPICS.find((t) => t.locale === locale && t.slug === slug) ?? null;
}

/** Темы языка — для ссылок с главной этого языка и блока «другие темы». */
export function topicsOf(locale: string): TopicPage[] {
  return TOPICS.filter((t) => t.locale === locale);
}

/** Языки, на которых есть эта тема, — для hreflang и переключателя на странице. */
export function topicLocales(slug: TopicSlug): TopicLocale[] {
  return TOPICS.filter((t) => t.slug === slug).map((t) => t.locale);
}

export function topicPath(locale: TopicLocale, slug: TopicSlug): string {
  return `${landingPath(locale)}/${slug}`;
}

/** hreflang темы: только языки, где она есть; `x-default` — немецкая версия. */
export function topicAlternates(slug: TopicSlug): Record<string, string> {
  const map: Record<string, string> = {};
  for (const l of topicLocales(slug)) map[l] = topicPath(l, slug);
  if (map.de) map["x-default"] = map.de;
  return map;
}

/**
 * Дата для «Stand» и `dateModified`: позднейшая из даты правки текста и даты
 * сверки источников закона. Текст могли не трогать, а источник перечитать — и
 * наоборот; читателю важна свежая из двух.
 */
export function topicUpdated(page: TopicPage): string {
  const checked = page.law ? latestCheck(page.law.sources) : null;
  return checked && checked > page.updated ? checked : page.updated;
}

/** Число слов основного текста — сторож держит немецкие страницы в 600–1000. */
export function topicWordCount(page: TopicPage): number {
  const parts: string[] = [
    page.h1,
    ...page.intro,
    ...(page.law ? [page.law.title, ...page.law.points, page.law.note] : []),
    ...(page.checklist
      ? [page.checklist.title, page.checklist.intro ?? "", ...page.checklist.items, page.checklist.note ?? ""]
      : []),
    page.problems.title,
    ...page.problems.items.flatMap((i) => [i.title, i.text]),
    page.solutions.title,
    ...page.solutions.items.flatMap((i) => [i.title, i.text]),
    page.solutions.limit ?? "",
    ...page.faq.flatMap((i) => [i.q, i.a]),
    page.cta.title,
    page.cta.text,
  ];
  return parts.join(" ").split(/\s+/).filter((w) => /\p{L}|\p{N}/u.test(w)).length;
}
