// Страницы под запросы (спек 2026-11-25-site-topic-pages): «одна страница
// отвечает на один запрос». Типы и подписи шаблона — без текстов самих страниц.

import type { Locale } from "@/lib/i18n/locales";
import type { LegalFactId } from "./legal-facts";

/** Языки, на которых бывают страницы тем. Английских нет — их нет в плане. */
export const TOPIC_LOCALES = ["de", "ru", "ro", "tr", "pl"] as const satisfies readonly Locale[];
export type TopicLocale = (typeof TOPIC_LOCALES)[number];

export function isTopicLocale(value: string): value is TopicLocale {
  return (TOPIC_LOCALES as readonly string[]).includes(value);
}

/**
 * Имя темы в адресе — одно на все языки, немецкое: «Bundesnetzagentur»,
 * «Übergabeprotokoll», «Subunternehmer» ищут этими словами на любом языке.
 */
export type TopicSlug =
  | "eintragung-bundesnetzagentur"
  | "fahrzeuguebergabeprotokoll"
  | "arbeitszeiterfassung-mindestlohn-paketzusteller"
  | "fuhrparkverwaltung-ohne-excel";

export type TopicPage = {
  slug: TopicSlug;
  locale: TopicLocale;
  /** Короткое имя темы — для ссылок с главной и между темами. */
  navLabel: string;
  metaTitle: string;
  metaDescription: string;
  /** Заголовок страницы — формулировка запроса. */
  h1: string;
  /** Дата последней правки текста (ISO); если есть источники закона — не раньше их сверки. */
  updated: string;
  /** Вступление: прямой ответ на запрос в два-три абзаца. */
  intro: string[];
  /** «Что говорит закон»: только у страниц, где есть что цитировать. */
  law?: {
    title: string;
    points: string[];
    /** Оговорка «не юридическая консультация». */
    note: string;
    sources: LegalFactId[];
  };
  /**
   * Файл для скачивания (образец протокола и т. п.) — путь от корня сайта, файл
   * лежит в `public/`. Слово «Muster» в заголовке страницы без этого поля — обещание
   * файла, которого нет; сторож не пропустит.
   */
  download?: { href: string; label: string };
  /** Перечень для дела — полезен и тому, кто не купит (документы к заявлению и т. п.). */
  checklist?: {
    title: string;
    intro?: string;
    items: string[];
    note?: string;
  };
  problems: { title: string; items: { title: string; text: string }[] };
  solutions: {
    title: string;
    items: { title: string; text: string; shot?: string; shotAlt?: string }[];
    /** Чего программа НЕ делает — честная граница, чтобы страница не обещала лишнего. */
    limit?: string;
  };
  faq: { q: string; a: string }[];
  cta: { title: string; text: string };
  /** Заготовка сообщения в WhatsApp — называет тему. */
  waPrefill: string;
};

/** Подписи шаблона, общие для всех тем языка. */
export type TopicUi = {
  updated: string;
  sources: string;
  faqTitle: string;
  priceTitle: string;
  moreTopics: string;
  /** Заголовок строки ссылок на главной. */
  topics: string;
  languages: string;
};

export const TOPIC_UI: Record<TopicLocale, TopicUi> = {
  de: {
    updated: "Stand",
    sources: "Quellen",
    faqTitle: "Häufige Fragen",
    priceTitle: "Was kostet KEPwise?",
    moreTopics: "Weitere Themen",
    topics: "Themen",
    languages: "Diese Seite in anderen Sprachen",
  },
  ru: {
    updated: "Актуально на",
    sources: "Источники",
    faqTitle: "Частые вопросы",
    priceTitle: "Сколько стоит KEPwise?",
    moreTopics: "Другие темы",
    topics: "Темы",
    languages: "Эта страница на других языках",
  },
  ro: {
    updated: "Actualizat la",
    sources: "Surse",
    faqTitle: "Întrebări frecvente",
    priceTitle: "Cât costă KEPwise?",
    moreTopics: "Alte teme",
    topics: "Teme",
    languages: "Această pagină în alte limbi",
  },
  tr: {
    updated: "Güncelleme",
    sources: "Kaynaklar",
    faqTitle: "Sık sorulan sorular",
    priceTitle: "KEPwise ne kadar?",
    moreTopics: "Diğer konular",
    topics: "Konular",
    languages: "Bu sayfa diğer dillerde",
  },
  pl: {
    updated: "Stan na",
    sources: "Źródła",
    faqTitle: "Najczęstsze pytania",
    priceTitle: "Ile kosztuje KEPwise?",
    moreTopics: "Inne tematy",
    topics: "Tematy",
    languages: "Ta strona w innych językach",
  },
};
