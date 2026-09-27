// Название ведомости на языке листа (просьба владельца 28.09). Название
// сохраняется тем текстом, что стоял в форме при создании, — на языке того, кто
// проводил. Если это стандартное название темы (из пресета, библиотеки или
// словаря категорий), на листе подписи и в заголовке показываем его на нужном
// языке: водитель-румын не должен подписываться под русским заголовком. Своё
// название, набранное руками, не трогаем — перевести его нечем.
import { t, LOCALES, type Locale } from "@/lib/i18n/messages";
import { BRIEFING_CATEGORY_KEY } from "./labels";
import { BRIEFING_PRESETS } from "./presets";
import { LIBRARY_TOPICS } from "./template-library";

const TITLE_KEYS: string[] = [
  ...new Set([
    ...BRIEFING_PRESETS.map((p) => p.titleKey),
    ...LIBRARY_TOPICS.map((topic) => topic.titleKey),
    ...Object.values(BRIEFING_CATEGORY_KEY),
  ]),
];

/** Ключ словаря, чьим текстом (на любом языке) совпадает название; иначе null. */
export function briefingTitleKey(title: string): string | null {
  const clean = title.trim();
  if (!clean) return null;
  for (const key of TITLE_KEYS) {
    for (const l of LOCALES) if (t(l, key) === clean) return key;
  }
  return null;
}

/** Название на языке `locale`: стандартное — переводим, своё — как есть. */
export function localizedBriefingTitle(title: string, locale: Locale): string {
  const key = briefingTitleKey(title);
  return key ? t(locale, key) : title;
}
