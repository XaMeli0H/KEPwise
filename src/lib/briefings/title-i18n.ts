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
  const key = keyOf(content, CONTENT_KEYS) ?? LEGACY_CONTENT[content.trim()] ?? null;
  return key ? t(locale, key) : null;
}

/**
 * Прежние тексты стандартного содержания. Ведомость хранит текст, что стоял при
 * проведении, — после правки словаря он перестал бы считаться стандартным, и лист
 * подписи у водителя другого языка остался бы на языке проводившего. До 18.10 в
 * теме «Ausweis» стоял пример с названиями перевозчиков (теперь — «KEP-Ausweis des
 * Auftraggebers»): такие ведомости по-прежнему переводятся по ключу.
 */
const LEGACY_CONTENT: Readonly<Record<string, string>> = {
  "Pflicht, Personalausweis oder Pass bei der Arbeit mitzuführen und der Finanzkontrolle Schwarzarbeit (Zoll) vorzuzeigen; nicht zu verwechseln mit dem Kundenausweis von GLS oder DPD.":
    "briefingPresetAusweisContent",
  "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском заказчика GLS или DPD.":
    "briefingPresetAusweisContent",
  "Obligația de a avea actul de identitate la tine în timpul lucrului și de a-l prezenta controlului vamal (FKS); a nu se confunda cu legitimația de la GLS sau DPD.":
    "briefingPresetAusweisContent",
  "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the GLS or DPD client pass.":
    "briefingPresetAusweisContent",
  "Çalışırken kimlik ya da pasaport taşıma ve gümrük denetimine (FKS) gösterme zorunluluğu; GLS veya DPD müşteri kartıyla karıştırılmamalı.":
    "briefingPresetAusweisContent",
  "Obowiązek posiadania przy sobie dowodu lub paszportu w pracy i okazania go kontroli celnej (FKS); nie mylić z przepustką klienta GLS czy DPD.":
    "briefingPresetAusweisContent",
  // Промежуточный вариант ветки (18.10, «Kundenausweis des Auftraggebers») — до KEP-Ausweis.
  "Pflicht, Personalausweis oder Pass bei der Arbeit mitzuführen und der Finanzkontrolle Schwarzarbeit (Zoll) vorzuzeigen; nicht zu verwechseln mit dem Kundenausweis des Auftraggebers.":
    "briefingPresetAusweisContent",
  "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском от Auftraggeber.":
    "briefingPresetAusweisContent",
  "Obligația de a avea actul de identitate la tine în timpul lucrului și de a-l prezenta controlului vamal (FKS); a nu se confunda cu legitimația de la Auftraggeber.":
    "briefingPresetAusweisContent",
  "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the Auftraggeber's client pass.":
    "briefingPresetAusweisContent",
  "Çalışırken kimlik ya da pasaport taşıma ve gümrük denetimine (FKS) gösterme zorunluluğu; Auftraggeber'in müşteri kartıyla karıştırılmamalı.":
    "briefingPresetAusweisContent",
  "Obowiązek posiadania przy sobie dowodu lub paszportu w pracy i okazania go kontroli celnej (FKS); nie mylić z przepustką od Auftraggebera.":
    "briefingPresetAusweisContent",
};
