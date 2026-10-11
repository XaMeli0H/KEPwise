// Переключатель месяца журнала «Заправки» (спек § 4.4): стрелки «раньше / позже» и название
// месяца. Обычные ссылки — работают без JS, месяц живёт в адресе. Фильтр и поиск при смене
// месяца сохраняются (иначе выбор сбрасывался бы на каждый клик). Вперёд за текущий месяц
// не ходим: заправок там быть не может.
import Link from "next/link";
import { intlLocale } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { transactionsHref, type TxFilter } from "@/lib/fuel-audit/filters";
import { shiftMonth } from "@/lib/fuel-audit/odometer-journal";
import type { MonthKey } from "@/lib/fuel-audit/month";

/** «September 2026» на языке человека; полдень UTC — чтобы пояс не сдвинул месяц. */
export function monthLabel(month: MonthKey, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-15T12:00:00Z`),
  );
}

export function MonthPicker({
  month,
  currentMonth,
  filter,
  query,
  locale,
}: {
  month: MonthKey;
  /** Текущий месяц фирмы: дальше стрелка «позже» не ведёт. */
  currentMonth: MonthKey;
  filter: TxFilter;
  query: string;
  locale: Locale;
}) {
  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";
  const hasNext = month < currentMonth;
  return (
    <div className="flex items-center gap-2">
      <Link
        replace
        scroll={false}
        href={transactionsHref(shiftMonth(month, -1), filter, query)}
        aria-label={t(locale, "fuelPeriodPrev")}
        className={arrow}
      >
        ‹
      </Link>
      <p className="min-w-0 flex-1 text-center text-sm font-medium capitalize">{monthLabel(month, locale)}</p>
      {hasNext ? (
        <Link
          replace
          scroll={false}
          href={transactionsHref(shiftMonth(month, 1), filter, query)}
          aria-label={t(locale, "fuelPeriodNext")}
          className={arrow}
        >
          ›
        </Link>
      ) : (
        <span aria-hidden className={`${arrow} opacity-30`}>
          ›
        </span>
      )}
    </div>
  );
}
