// Блок «Динамика» (§ 7, экран 3): литры и нетто по половинам счёта за год.
//
// Шаг — половина счёта Hoyer (1–15 и 16–конец), а не месяц: человек сверяет период
// счёта, и месячный столбик пришлось бы складывать из двух разных счетов.
//
// Половины без единой заправки остаются в списке нулевыми полосами. Пропустить их
// значило бы нарисовать ровный ряд там, где была дыра, — а дыра как раз и есть то, что
// объясняет странный расход соседнего периода.
//
// Литры — только основного продукта парка (решение 1): дизель и AdBlue в одну полосу
// не складываются. Деньги складываются: это один счёт.
import { formatNumber } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import type { HalfPoint } from "@/lib/fuel-audit/analytics-query";
import type { FuelProduct } from "@/types/database";

export function AnalyticsTrend({
  series,
  product,
  locale,
  empty,
}: {
  series: HalfPoint[];
  /** Основной продукт парка — им подписаны литры. */
  product: FuelProduct;
  locale: Locale;
  empty: React.ReactNode;
}) {
  const maxNet = Math.max(...series.map((h) => h.netAmount), 0.0001);
  const maxLiters = Math.max(...series.map((h) => h.liters), 0.0001);

  if (series.every((h) => h.netAmount === 0 && h.liters === 0)) {
    return <div className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</div>;
  }

  return (
    <div className="rounded-2xl bg-card p-3 shadow-sm">
      <p className="text-xs text-muted-foreground">
        {t(locale, productLabelKey(product))} · {t(locale, "fuelTotalNet")}
      </p>
      <ul className="mt-2 space-y-1.5">
        {series.map((h) => (
          <li key={h.from} className="flex items-center gap-2">
            {/* Дата начала половины: «01.09.26» / «16.09.26» — короче любой подписи
                словами и читается колонкой сверху вниз. */}
            <span className="w-16 shrink-0 text-xs tabular-nums text-muted-foreground">
              {`${h.from.slice(8, 10)}.${h.from.slice(5, 7)}.${h.from.slice(2, 4)}`}
            </span>
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block h-2 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-accent"
                  style={{ width: `${(h.netAmount / maxNet) * 100}%` }}
                />
              </span>
              <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-muted-foreground/50"
                  style={{ width: `${(h.liters / maxLiters) * 100}%` }}
                />
              </span>
            </span>
            <span className="w-28 shrink-0 text-right text-xs tabular-nums">
              <span className="block font-medium">{formatNumber(h.netAmount, locale, 2)} €</span>
              <span className="block text-muted-foreground">
                {formatNumber(h.liters, locale, 1)} {t(locale, productUnitKey(product))}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
