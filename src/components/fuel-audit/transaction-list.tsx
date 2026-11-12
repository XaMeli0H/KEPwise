// Список заправок: одна строка — одна заправка, вся строка ведёт в карточку.
//
// Порядок чтения строки задан вопросом экрана («сколько и почём»): слева время и то,
// КТО заправлялся (карта, водитель, машина, станция), справа — сколько и на сколько.
// Литры и деньги — tabular-nums, поэтому колонка цифр читается сверху вниз без скачков.
//
// Продукт подписан у КАЖДОЙ строки, а не только у необычной: дизель и AdBlue не
// складываются (решение 1), и человек должен видеть, что за литры он смотрит, не
// догадываясь по объёму.
//
// Аннулированная строка (решение 15) остаётся видимой, но приглушена и перечёркнута:
// она не в суммах, и по внешнему виду это ясно до чтения чипа.
import { lineNet } from "@/lib/fuel-audit/line-net";
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { productLabelKey, productUnitKey, resolutionLabelKey } from "@/lib/fuel-audit/labels";
import { ProductBadge, productNeedsBadge } from "@/components/fuel-audit/product-badge";
import { needsBinding } from "@/lib/fuel-audit/audited";
import type { TransactionListRow } from "@/lib/fuel-audit/query";
import { stationLabel } from "@/lib/fuel-audit/station-name";

export function TransactionList({
  rows,
  locale,
  tz,
  empty,
}: {
  rows: TransactionListRow[];
  locale: Locale;
  /** Пояс организации: время заправки показываем в нём, а не в поясе браузера. */
  tz: string;
  /** Текст пустого списка — у каждого места он свой («ещё нет» ≠ «нет под фильтром»). */
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</p>;
  }

  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const voided = !!r.voided_at;
        const resolutionKey = resolutionLabelKey(r.resolution);
        // Только номер карты: в счёте провайдера карта названа номером
        // («Karte: 482682»), по нему человек и сверяет экран с бумагой.
        // Метку из файла («KURIER 2») не показываем нигде (решение владельца
        // 21.09): она дублирует номер, расходится с реестром и мешает читать.
        // В базе она остаётся — строка заправки это копия документа.
        const who = [
          r.card_number_raw,
          r.employee?.full_name,
          r.vehicle?.plate_number,
        ].filter(Boolean) as string[];

        return (
          <li key={r.id}>
            <Link prefetch={false}
              href={`/fuel/transactions/${r.id}`}
              className={`block rounded-2xl bg-card p-3 shadow-sm transition duration-100 active:scale-[0.99] ${voided ? "opacity-60" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={`text-sm font-medium tabular-nums ${voided ? "line-through" : ""}`}>
                    {formatDateTime(r.occurred_at, tz, locale)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{who.join(" · ")}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {stationLabel(r.station)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-sm font-semibold tabular-nums ${voided ? "line-through" : ""}`}>
                    {formatNumber(r.liters, locale, 1)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {t(locale, productUnitKey(r.product))}
                    </span>
                  </p>
                  {productNeedsBadge(r.product) ? (
                    <ProductBadge
                      product={r.product}
                      label={t(locale, productLabelKey(r.product))}
                      notAudited={t(locale, "fuelAdblueNotAudited")}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">{t(locale, productLabelKey(r.product))}</p>
                  )}
                  {/* Нетто строки — из счёта, если он её подтвердил (lineNet): иначе строка
                      из PDF-счёта была «без цены» при полном итоге периода. */}
                  {lineNet(r) == null ? (
                    <p className="text-xs text-warning">{t(locale, "fuelNoPrice")}</p>
                  ) : (
                    <p className="text-xs tabular-nums">{formatNumber(lineNet(r) as number, locale, 2)} €</p>
                  )}
                </div>
              </div>
              {(voided || resolutionKey) && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {voided && (
                    <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                      {t(locale, "fuelTxVoided")}
                    </span>
                  )}
                  {resolutionKey && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        // Привязанная руками и AdBlue (вне аудита, 12.11) — спокойным тоном:
                        // строка говорит, что удалось определить, но привязать не зовёт.
                        r.resolution === "override" || !needsBinding(r)
                          ? "bg-muted text-muted-foreground"
                          : "bg-warning/15 text-warning"
                      }`}
                    >
                      {t(locale, resolutionKey)}
                    </span>
                  )}
                </div>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
