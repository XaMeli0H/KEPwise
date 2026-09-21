// Заправки по картам — как в счёте провайдера.
//
// Счёт Hoyer читается так: «Karte: 482682», под ней заправки этой
// карты за период по возрастанию даты, затем подытог. Экран, где карты идут
// вперемешку по дате, заставляет водить пальцем по бумаге и искать строки
// одной карты глазами.
//
// Строку заправки не переписываем — она общая с карточкой заправки, где
// группировать нечего (там все строки одной карты). Здесь только обёртка.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { groupByCard } from "@/lib/fuel-audit/group-by-card";
import { summarize } from "@/lib/fuel-audit/totals";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { TransactionList } from "./transaction-list";
import type { TransactionListRow } from "@/lib/fuel-audit/query";

export function TransactionCardGroups({
  rows,
  locale,
  tz,
  empty,
}: {
  rows: TransactionListRow[];
  locale: Locale;
  tz: string;
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</p>;
  }

  const groups = groupByCard(rows);

  return (
    <div className="space-y-4">
      {groups.map((g) => {
        // Подытог по группе считает та же функция, что и итог периода: два
        // разных расчёта разошлись бы, и человек увидел бы, что сумма карт не
        // равна общей сумме.
        const totals = summarize(g.rows);
        // Метка карты из файла не показывается (решение владельца 21.09) —
        // рядом с номером стоят только держатель и машина.
        const who = [g.holder, g.vehicle].filter(Boolean).join(" · ");

        return (
          <section key={g.number}>
            <header className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1">
              {/* Номер карты ведёт: в счёте карта названа именно номером, и
                  сверять экран с бумагой человек будет по нему. */}
              <h3 className="text-sm font-semibold tabular-nums">
                {t(locale, "fcNumber")}: {g.number}
              </h3>
              {who && <span className="text-xs text-muted-foreground">{who}</span>}
            </header>

            <TransactionList rows={g.rows} locale={locale} tz={tz} empty={empty} />

            {/* Подытог — как «Zw.-Summe» в счёте: литры отдельно по продуктам
                (дизель и AdBlue не складываются), деньги одной суммой. */}
            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-1">
              <span className="text-xs text-muted-foreground">
                {t(locale, "fuelCardTotal")}
                {" · "}
                <span className="tabular-nums">
                  {tFormat(locale, "fuelSearchCount", {
                    n: String(totals.count),
                    m: String(g.rows.length),
                  })}
                </span>
              </span>
              <span className="flex flex-wrap items-baseline gap-x-3 text-xs">
                {totals.byProduct.map((p) => (
                  <span key={p.product} className="tabular-nums text-muted-foreground">
                    {formatNumber(p.liters, locale, 1)} {t(locale, productUnitKey(p.product))}{" "}
                    <span className="text-[11px]">{t(locale, productLabelKey(p.product))}</span>
                  </span>
                ))}
                {/* Без цены осталась хоть одна заправка — подытог неполный, и молчать
                    об этом нельзя: иначе сумма карты читается как окончательная. */}
                {totals.unpriced > 0 && (
                  <span className="tabular-nums text-warning">
                    {t(locale, "fuelUnpriced")}: {totals.unpriced}
                  </span>
                )}
                {/* Карта, где цены нет ни у одной заправки, стоила не «0,00 €», а
                    «посчитать не по чему» — тот же прочерк, что и в итоге экрана. */}
                <span className="font-semibold tabular-nums">
                  {totals.unpriced === totals.count ? "—" : `${formatNumber(totals.netAmount, locale, 2)} €`}
                </span>
              </span>
            </div>
          </section>
        );
      })}
    </div>
  );
}
