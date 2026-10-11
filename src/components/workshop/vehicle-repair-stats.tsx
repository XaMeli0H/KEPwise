import Link from "next/link";
import { BarChart } from "@/components/ui/bar-chart";
import { formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { VehicleRepairStats } from "@/lib/maintenance/query";

/**
 * Расходы на ремонты выбранной машины за год: итог, разрез по месяцам и переключатель
 * года (переехало из карточки машины). Ремонт относится к периоду по дате работы.
 * Серверный компонент: годы — обычные ссылки.
 */
export function VehicleRepairStatsCard({
  stats,
  locale,
  yearHref,
}: {
  stats: VehicleRepairStats;
  locale: Locale;
  /** Адрес списка с другим годом (остальные фильтры сохраняются). */
  yearHref: (year: number) => string;
}) {
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  // Выбранный год показываем даже без ремонтов в нём — иначе переключатель его теряет.
  const years = stats.years.includes(stats.year) ? stats.years : [stats.year, ...stats.years].sort((a, b) => b - a);

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{tFormat(locale, "repairStatsTitle", { year: stats.year })}</h2>
          <p className="text-xs text-muted-foreground">{tFormat(locale, "repairStatsCount", { n: stats.count })}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "repairStatsAllNote")}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-semibold tabular-nums">{formatNumber(stats.total, locale, 2)} €</p>
          {/* Итог года занижен: у части запчастей цена не внесена. */}
          {stats.unknownPrice > 0 && (
            <p className="max-w-40 text-xs text-warning">{tFormat(locale, "repairTotalsUnknown", { n: stats.unknownPrice })}</p>
          )}
        </div>
      </div>
      <BarChart
        points={stats.months.map((m, i) => ({
          label: monthFmt.format(new Date(Date.UTC(2000, i, 1))),
          value: m.total,
        }))}
        format={(n) => formatNumber(n, locale, 0)}
      />
      {years.length > 1 && (
        <nav aria-label={t(locale, "repairStatsYear")} className="flex flex-wrap gap-1.5">
          {years.map((y) => (
            <Link
              key={y}
              prefetch={false}
              href={yearHref(y)}
              replace
              aria-current={y === stats.year ? "true" : undefined}
              className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium tabular-nums ${
                y === stats.year
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              {y}
            </Link>
          ))}
        </nav>
      )}
    </section>
  );
}
