// Подпись момента для карты: «с 14:20» читается как сегодня, и если машина
// встала вчера вечером, диспетчер утром читает «стоит с 22:40» как будущее
// (прогон 25.09). Поэтому: сегодня — только время; на этой неделе — день
// недели и время («вт 14:20»); дальше — дата и время. Пояс — организации.
import { formatDateTime, formatTime, intlLocale } from "@/lib/i18n/datetime";

const WEEK_MS = 6 * 24 * 60 * 60_000;

function dayKey(d: Date, tz: string | null): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz ?? "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function whenLabel(iso: string | null, now: Date, tz: string | null, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (dayKey(d, tz) === dayKey(now, tz)) return formatTime(iso, tz, locale);
  if (now.getTime() - d.getTime() < WEEK_MS) {
    const weekday = new Intl.DateTimeFormat(intlLocale(locale), { timeZone: tz ?? "Europe/Berlin", weekday: "short" }).format(d);
    return `${weekday} ${formatTime(iso, tz, locale)}`;
  }
  return formatDateTime(iso, tz, locale);
}
