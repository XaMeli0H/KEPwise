// Подпись начала данных у графика по месяцам (численность).
import { intlLocale } from "@/lib/i18n/datetime";
import { tFormat, type Locale } from "@/lib/i18n/messages";

/** «03.2026» — месяц начала данных, без падежей. */
function monthNumeric(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/**
 * «данные с 03.2026» — когда данные начинаются позже первого месяца окна (фирма
 * моложе окна): пустые месяцы надо сказать словами; иначе null. С 05.10 график
 * по месяцам на дашбордах один — численность (пробег заменён свободными машинами по дням).
 */
export function dataSinceNote(dataStart: string | null, firstMonth: string, locale: Locale): string | null {
  return dataStart && dataStart > firstMonth ? tFormat(locale, "dashDataSince", { month: monthNumeric(dataStart, locale) }) : null;
}
