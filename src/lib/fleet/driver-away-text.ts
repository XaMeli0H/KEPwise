// Подпись «в отпуске по 12.10» / «сегодня отсутствует» на языке человека — одна на парк,
// карточку машины и мастер замены (05.10). Правила подписи — driverAwayLabel.
import { tFormat, t, type Locale } from "@/lib/i18n/messages";
import { intlLocale } from "@/lib/i18n/datetime";
import { awayDay, driverAwayLabel, type DriverAway } from "./driver-away";

export function driverAwayText(away: DriverAway | null | undefined, today: string, locale: Locale): string | null {
  if (!away) return null;
  const { key, date } = driverAwayLabel(away, today);
  return date ? tFormat(locale, key, { date: awayDay(date, today, intlLocale(locale)) }) : t(locale, key);
}
