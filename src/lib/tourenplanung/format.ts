// src/lib/tourenplanung/format.ts — подписи дней и диапазонов, общие для
// сервера и клиента. Intl по локали приложения, дата всегда без часового
// пояса (день плана — календарный). Локаль — через `intlLocale`: `en` у Intl
// американский, и в плане туров вместо 14.09 выходило 09/14.
import { intlLocale, weekdayShortOfDay } from "@/lib/i18n/datetime";
/** День недели — из своего справочника: у Intl он на сервере и в Safari разный (datetime.ts). */
export function dayShort(iso: string, locale: string): string {
  return weekdayShortOfDay(iso, locale);
}

export function dayNum(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** Первая буква заглавная по правилам локали (турецкая «i» → «İ»); остальное как есть. */
export function capFirst(text: string, locale: string): string {
  const [first = "", ...rest] = Array.from(text);
  return first.toLocaleUpperCase(intlLocale(locale)) + rest.join("");
}

/**
 * «2026-10» → «Октябрь 2026» / «Oktober 2026». Месяц берётся отдельно от года:
 * вместе Intl по-русски отдаёт «октябрь 2026 г.», а заглавной нужна одна первая
 * буква — CSS `capitalize` поднимал каждое слово («2026 Г.»).
 */
export function monthTitle(month: string, locale: string): string {
  const name = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
  return `${capFirst(name, locale)} ${month.slice(0, 4)}`;
}

/** Следующий календарный день (ISO), без часового пояса. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * «Чт–Сб» или «Чт» для набора дней; дни не подряд — перечислением «Пн, Ср»:
 * с 25.09 в плане выбирают любые дни недели, и тире врало бы про середину.
 */
export function daysLabel(dates: string[], locale: string): string {
  if (!dates.length) return "";
  const sorted = [...dates].sort();
  const a = dayShort(sorted[0], locale);
  if (sorted.length === 1) return a;
  const contiguous = sorted.every((d, i) => i === 0 || d === nextDay(sorted[i - 1]));
  if (!contiguous) return sorted.map((d) => dayShort(d, locale)).join(", ");
  return `${a}–${dayShort(sorted[sorted.length - 1], locale)}`;
}

/** Индексы дней недели → «Mo–Mi» / «Do» / «Mo, Mi» (для листа на стену, по-немецки). */
export function dayIndexLabel(idx: number[], days: string[], locale = "de"): string {
  if (!idx.length) return "";
  const sorted = [...idx].sort((a, b) => a - b);
  const contiguous = sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1);
  if (contiguous) return daysLabel(sorted.map((i) => days[i]), locale);
  return sorted.map((i) => dayShort(days[i], locale)).join(", ");
}

/** Индексы тура: «99310,99330» → «99310, 99330» — после запятой есть где перенести строку (17.10). */
export function zoneText(zone: string): string {
  return zone.replace(/\s*,\s*/g, ", ").trim();
}
