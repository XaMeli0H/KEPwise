// Блок «Станции» (§ 7, экран 3): где заправляемся и почём.
//
// Карточками, а не таблицей: на телефоне таблица из пяти колонок превращается в
// горизонтальную прокрутку, а этот блок смотрят чаще всего именно с телефона. На
// компьютере карточки становятся сеткой и занимают ширину.
//
// Средняя цена — по строкам, у которых цена есть, и рядом всегда стоит «без цены: N»
// (см. by-station.ts): станция, где мы просто не завели договорную цену, не должна
// выглядеть самой дешёвой.
import { formatNumber } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import type { StationTotals } from "@/lib/fuel-audit/by-station";

export function AnalyticsStations({
  stations,
  locale,
  empty,
}: {
  stations: StationTotals[];
  locale: Locale;
  empty: React.ReactNode;
}) {
  if (stations.length === 0) {
    return <div className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</div>;
  }

  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {stations.map((s) => (
        <li key={s.stationId} className="rounded-2xl bg-card p-3 shadow-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-sm font-medium">{s.name || t(locale, "fuelStation")}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {formatNumber(s.netAmount, locale, 2)} €
            </span>
          </div>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {t(locale, "fuelTotalCount")}: {s.count}
          </p>

          <ul className="mt-2 space-y-1 border-t border-border pt-2">
            {s.byProduct.map((p) => (
              <li key={p.product} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-muted-foreground">{t(locale, productLabelKey(p.product))}</span>
                <span className="shrink-0 tabular-nums">
                  {formatNumber(p.liters, locale, 1)} {t(locale, productUnitKey(p.product))}
                  {p.avgNetPrice != null && (
                    <span className="text-muted-foreground">
                      {" · "}
                      {formatNumber(p.avgNetPrice, locale, 3)} €/{t(locale, productUnitKey(p.product))}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>

          {/* Без цены средняя посчитана не по всем строкам — молчать об этом значит
              объявить станцию дешевле, чем она есть. */}
          {s.unpriced > 0 && (
            <p className="mt-2 text-xs font-medium tabular-nums text-warning">
              {t(locale, "fuelUnpriced")}: {s.unpriced}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
