"use client";

// Выбор периода: стрелки «предыдущий/следующий», пресеты чипами и дата-якорь.
//
// Счёт Hoyer приходит двумя половинками месяца, поэтому первый ряд — именно они, а не
// «месяц»: человек сверяет период счёта, а не календарь. Стрелки шагают по тем же
// половинкам (1–15 → 16–конец → 1–15 следующего), потому что «предыдущий период» для
// счёта — это не «минус месяц».
//
// Пресеты — обычные ссылки: работают без JS, период живёт в адресе и делится ссылкой.
// Фильтр при смене периода сохраняется (и наоборот) — иначе выбор сбрасывался бы на
// каждый клик.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId } from "react";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { nextPeriod, previousPeriod, resolvePeriod, type Period, type PeriodPreset } from "@/lib/fuel-audit/period";
import { transactionsHref, type TxFilter } from "@/lib/fuel-audit/filters";
import { Input, Label } from "@/components/ui/input";

const PRESETS: { preset: PeriodPreset; key: string }[] = [
  { preset: "invoice_1_15", key: "fuelPeriodInvoice1" },
  { preset: "invoice_16_end", key: "fuelPeriodInvoice2" },
  { preset: "month", key: "fuelPeriodMonth" },
  { preset: "quarter", key: "fuelPeriodQuarter" },
  { preset: "year", key: "fuelPeriodYear" },
  { preset: "custom", key: "fuelPeriodCustom" },
];

export function PeriodPicker({
  period,
  filter,
  tz,
  query = "",
}: {
  period: Period;
  filter: TxFilter;
  /** Пояс организации — даты периода календарные, показываем их без сдвига. */
  tz: string;
  /** Поиск сохраняется при смене периода — как и фильтр. */
  query?: string;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const uid = useId();

  // Календарная дата («2026-09-01») без времени: полдень UTC, иначе пояс сдвинет её на сутки.
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const href = (p: Period) => transactionsHref(p, filter, "/fuel/transactions", query);
  const go = (p: Period) => router.replace(href(p));

  /** Клик по чипу: тот же якорь, другой пресет. «Свой» стартует с текущего диапазона. */
  const presetPeriod = (preset: PeriodPreset): Period =>
    preset === "custom"
      ? resolvePeriod("custom", period.from, { from: period.from, to: period.to })
      : resolvePeriod(preset, period.from);

  /** Выбранный день: для счёта — та половина месяца, в которую он попал. */
  const periodWithDay = (date: string): Period => {
    if (period.preset === "invoice_1_15" || period.preset === "invoice_16_end") {
      return resolvePeriod(Number(date.slice(8, 10)) <= 15 ? "invoice_1_15" : "invoice_16_end", date);
    }
    return resolvePeriod(period.preset, date);
  };

  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";
  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Link replace href={href(previousPeriod(period))} aria-label={t("fuelPeriodPrev")} className={arrow} scroll={false}>
          ‹
        </Link>
        <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
          {day(period.from)} – {day(period.to)}
        </p>
        <Link replace href={href(nextPeriod(period))} aria-label={t("fuelPeriodNext")} className={arrow} scroll={false}>
          ›
        </Link>
      </div>

      {/* Переносим, а не прокручиваем: шесть пресетов при горизонтальной прокрутке
          обрезаются на любом экране, и половину выбора человек просто не видит. */}
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map(({ preset, key }) => (
          <Link replace key={preset} href={href(presetPeriod(preset))} scroll={false} className={chip(period.preset === preset)}>
            {t(key)}
          </Link>
        ))}
      </div>

      {period.preset === "custom" ? (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor={`${uid}-from`}>{t("rptDateFrom")}</Label>
            <Input
              id={`${uid}-from`}
              type="date"
              value={period.from}
              onChange={(e) =>
                e.target.value && go(resolvePeriod("custom", period.from, { from: e.target.value, to: period.to }))
              }
            />
          </div>
          <div>
            <Label htmlFor={`${uid}-to`}>{t("rptDateTo")}</Label>
            <Input
              id={`${uid}-to`}
              type="date"
              value={period.to}
              onChange={(e) =>
                e.target.value && go(resolvePeriod("custom", period.from, { from: period.from, to: e.target.value }))
              }
            />
          </div>
        </div>
      ) : (
        <div>
          <Label htmlFor={`${uid}-anchor`}>{t("fuelPeriodAnchor")}</Label>
          <Input
            id={`${uid}-anchor`}
            type="date"
            value={period.from}
            onChange={(e) => e.target.value && go(periodWithDay(e.target.value))}
          />
        </div>
      )}
    </div>
  );
}
