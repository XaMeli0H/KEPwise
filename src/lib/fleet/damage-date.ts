// Момент акта повреждений для экрана и печатного акта (M7, 27.09).
//
// Раньше `Intl.DateTimeFormat` без `timeZone` форматировал в поясе СЕРВЕРА — на
// Vercel это UTC, и акт, подписанный в 21:30 по Берлину, печатался как 19:30
// (а после полуночи — вчерашним днём). Акт — документ для страховой и водителя:
// время в нём обязано совпадать с тем, что человек видел на часах.
import { intlLocale } from "@/lib/i18n/datetime";

export function damageDateStr(iso: string, locale: string, tz: string | null | undefined): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: tz || "Europe/Berlin",
  }).format(d);
}
