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

/** Черновое содержание тем (перечень, что входит в инструктаж) — тоже стандартный текст. */
const CONTENT_KEYS: string[] = [...new Set(BRIEFING_PRESETS.map((p) => p.contentKey))];

function keyOf(text: string, keys: string[]): string | null {
  const clean = text.trim();
  if (!clean) return null;
  for (const key of keys) {
    for (const l of LOCALES) if (t(l, key).trim() === clean) return key;
  }
  return null;
}

/** Ключ словаря, чьим текстом (на любом языке) совпадает название; иначе null. */
export function briefingTitleKey(title: string): string | null {
  return keyOf(title, TITLE_KEYS);
}

/** Название на языке `locale`: стандартное — переводим, своё — как есть. */
export function localizedBriefingTitle(title: string, locale: Locale): string {
  const key = briefingTitleKey(title);
  return key ? t(locale, key) : title;
}

/**
 * Содержание на языке `locale`: стандартный перечень темы — переводим по
 * словарю; изменённый руками — null (его переводит машина или оставляем).
 */
export function standardBriefingContent(content: string, locale: Locale): string | null {
  const key = keyOf(content, CONTENT_KEYS);
  return key ? t(locale, key) : legacyContent(content, locale);
}

/**
 * Прежние тексты стандартного содержания. Ведомость хранит текст, что стоял при
 * проведении, — после правки словаря он перестал бы считаться стандартным, и лист
 * подписи у водителя другого языка остался бы на языке проводившего. Подписанное
 * не переписываем: такая ведомость показывается на языке читателя, но словами
 * ТОЙ версии, под которой подписывали (с GLS — как было; не текущий KEP-Ausweis).
 * Версии темы «Ausweis»: GLS (до 18.10), промежуточная «Kundenausweis des
 * Auftraggebers» (ветка 18.10), текущая — по ключу словаря.
 */
/** Версия до 18.10: пример с названиями перевозчиков. */
const AUSWEIS_GLS_VERSION: Readonly<Record<Locale, string>> = {
  de: "Pflicht, Personalausweis oder Pass bei der Arbeit mitzuführen und der Finanzkontrolle Schwarzarbeit (Zoll) vorzuzeigen; nicht zu verwechseln mit dem Kundenausweis von GLS oder DPD.",
  ru: "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском заказчика GLS или DPD.",
  ro: "Obligația de a avea actul de identitate la tine în timpul lucrului și de a-l prezenta controlului vamal (FKS); a nu se confunda cu legitimația de la GLS sau DPD.",
  en: "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the GLS or DPD client pass.",
  tr: "Çalışırken kimlik ya da pasaport taşıma ve gümrük denetimine (FKS) gösterme zorunluluğu; GLS veya DPD müşteri kartıyla karıştırılmamalı.",
  pl: "Obowiązek posiadania przy sobie dowodu lub paszportu w pracy i okazania go kontroli celnej (FKS); nie mylić z przepustką klienta GLS czy DPD.",
};

/** Промежуточная версия ветки 18.10: «Kundenausweis des Auftraggebers». */
const AUSWEIS_INTERMEDIATE_VERSION: Readonly<Record<Locale, string>> = {
  de: "Pflicht, Personalausweis oder Pass bei der Arbeit mitzuführen und der Finanzkontrolle Schwarzarbeit (Zoll) vorzuzeigen; nicht zu verwechseln mit dem Kundenausweis des Auftraggebers.",
  ru: "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском от Auftraggeber.",
  ro: "Obligația de a avea actul de identitate la tine în timpul lucrului și de a-l prezenta controlului vamal (FKS); a nu se confunda cu legitimația de la Auftraggeber.",
  en: "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the Auftraggeber's client pass.",
  tr: "Çalışırken kimlik ya da pasaport taşıma ve gümrük denetimine (FKS) gösterme zorunluluğu; Auftraggeber'in müşteri kartıyla karıştırılmamalı.",
  pl: "Obowiązek posiadania przy sobie dowodu lub paszportu w pracy i okazania go kontroli celnej (FKS); nie mylić z przepustką od Auftraggebera.",
};

const LEGACY_CONTENT_VERSIONS: readonly Readonly<Record<Locale, string>>[] = [AUSWEIS_GLS_VERSION, AUSWEIS_INTERMEDIATE_VERSION];

/** Старая версия, чьим текстом (на любом языке) совпадает содержание, — на языке `locale`. */
function legacyContent(content: string, locale: Locale): string | null {
  const clean = content.trim();
  for (const version of LEGACY_CONTENT_VERSIONS) {
    for (const l of LOCALES) if (version[l].trim() === clean) return version[locale];
  }
  return null;
}
