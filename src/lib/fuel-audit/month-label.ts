// Название месяца без словаря: чистый Intl, чтобы клиентский код не тянул messages.ts в браузер.
import { intlLocale } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";

/**
 * «Сентябрь 2026» на языке человека: название месяца и год, первая буква строки заглавная,
 * без «г.»/«р.» (их даёт Intl для ru/ro и т.п.). Собрано из частей, а не вычищено из текста;
 * полдень UTC — чтобы пояс не сдвинул месяц. Заглавную ставим здесь — CSS `capitalize`
 * поднял бы и «г.».
 */
export function monthLabel(month: string, locale: Locale): string {
  const loc = intlLocale(locale);
  const parts = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" }).formatToParts(
    new Date(`${month}-15T12:00:00Z`),
  );
  const name = parts.find((p) => p.type === "month")?.value ?? "";
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const text = `${name} ${year}`.trim();
  return text.charAt(0).toLocaleUpperCase(loc) + text.slice(1);
}

/** «Окт» / «Oct»: короткое имя месяца без года — заголовок колонки на телефоне. */
export function monthShortLabel(month: string, locale: Locale): string {
  const loc = intlLocale(locale);
  const name = new Intl.DateTimeFormat(loc, { month: "short", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`)).replace(/\.$/, "");
  return name.charAt(0).toLocaleUpperCase(loc) + name.slice(1);
}
