// Подписи месяцев графиков: текущий (неполный) месяц и начало данных.
import { intlLocale } from "@/lib/i18n/datetime";
import { tFormat, type Locale } from "@/lib/i18n/messages";

/** «октябрь, по 5-е» — текущий месяц неполный, и это надо сказать на оси. */
export function monthUpTo(today: string, locale: Locale): string {
  const [y, m, d] = today.split("-").map(Number);
  const month = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return tFormat(locale, "dashMonthUpTo", { month, day: String(d) });
}

/** «03.2026» — месяц начала данных, без падежей. */
function monthNumeric(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/**
 * «данные с 03.2026» — когда данные начинаются позже первого месяца окна (фирма
 * моложе окна): пустые месяцы надо сказать словами. Одно правило на все три
 * графика (численность, отсутствия, пробег); иначе null.
 */
export function dataSinceNote(dataStart: string | null, firstMonth: string, locale: Locale): string | null {
  return dataStart && dataStart > firstMonth ? tFormat(locale, "dashDataSince", { month: monthNumeric(dataStart, locale) }) : null;
}
