// src/lib/tourenplanung/format.ts — подписи дней и диапазонов, общие для
// сервера и клиента. Intl по локали приложения, дата всегда без часового
// пояса (день плана — календарный). Локаль — через `intlLocale`: `en` у Intl
// американский, и в плане туров вместо 14.09 выходило 09/14.
import { intlLocale } from "@/lib/i18n/datetime";
export function dayShort(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

export function dayNum(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** «Чт–Сб» или «Чт» для набора дней. */
export function daysLabel(dates: string[], locale: string): string {
  if (!dates.length) return "";
  const a = dayShort(dates[0], locale);
  if (dates.length === 1) return a;
  return `${a}–${dayShort(dates[dates.length - 1], locale)}`;
}

/** Индексы дней недели → «Mo–Mi» / «Do» / «Mo, Mi» (для листа на стену, по-немецки). */
export function dayIndexLabel(idx: number[], days: string[], locale = "de"): string {
  if (!idx.length) return "";
  const sorted = [...idx].sort((a, b) => a - b);
  const contiguous = sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1);
  if (contiguous) return daysLabel(sorted.map((i) => days[i]), locale);
  return sorted.map((i) => dayShort(days[i], locale)).join(", ");
}
