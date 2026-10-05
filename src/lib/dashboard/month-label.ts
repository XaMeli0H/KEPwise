// Подпись текущего (неполного) месяца для оси и подсказки графика.
import { intlLocale } from "@/lib/i18n/datetime";
import { tFormat, type Locale } from "@/lib/i18n/messages";

/** «октябрь, по 5-е» — текущий месяц неполный, и это надо сказать на оси. */
export function monthUpTo(today: string, locale: Locale): string {
  const [y, m, d] = today.split("-").map(Number);
  const month = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return tFormat(locale, "dashMonthUpTo", { month, day: String(d) });
}
