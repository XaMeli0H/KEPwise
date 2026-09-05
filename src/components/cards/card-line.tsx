// Строка карты в реестре по макету пользователя: провайдер и маска номера,
// машина с водителем, полоса «факт против нормы» и крупный факт справа.
// Невыданная карта показывает срок, заблокированная/утерянная — приглушена.
import Link from "next/link";
import { t, tFormat } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { daysUntilExpiry, limitProgress, normProgress, overspendPct } from "@/lib/cards/logic";
import { FC_HEALTH_KEY, FC_HEALTH_TONE, TONE_PILL } from "@/lib/cards/labels";
import type { CardRow } from "@/lib/cards/query";

/** «2026-09» → «сентябрь» на языке пользователя. */
function monthName(ym: string, locale: Locale): string {
  const d = new Date(`${ym}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ym;
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(d);
}

/** Последние 4 знака номера отдельно — маска рисуется точками, как в макете. */
function tail(cardNumber: string): string {
  const clean = cardNumber.replace(/\s+/g, "");
  return clean.length <= 4 ? clean : clean.slice(-4);
}

export function CardLine({
  card,
  locale,
  today,
}: {
  card: CardRow;
  locale: Locale;
  today: string;
}) {
  const dim = card.status === "blocked" || card.status === "lost" || card.status === "archived";
  const pct = overspendPct(card.actualConsumption, card.consumption_norm);
  const progress = normProgress(card.actualConsumption, card.consumption_norm);
  const over = pct != null && pct > 0;
  const days = daysUntilExpiry(card.valid_until, today);
  const limitPct = limitProgress(card.spentThisMonth, card.monthly_limit_liters);
  const overLimit = limitPct != null && limitPct > 100;
  const tone = FC_HEALTH_TONE[card.health];

  return (
    <Link
      href={`/cards/registry/${card.id}`}
      className={`block rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99] ${
        over ? "ring-1 ring-danger/50" : ""
      } ${dim ? "opacity-60" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            <span className="font-semibold">{card.provider}</span>
            <span className="ml-2 text-muted-foreground">••••</span>
            <span className="ml-1.5 font-semibold tabular-nums">{tail(card.card_number)}</span>
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {card.holderName
              ? [card.plateNumber, card.holderName].filter(Boolean).join(" · ")
              : t(locale, "fcNotIssued")}
          </p>
        </div>

        {/* Справа — главное число: факт расхода, либо срок/статус. */}
        {card.actualConsumption != null && !dim ? (
          <p className={`shrink-0 text-sm font-semibold tabular-nums ${over ? "text-danger" : "text-success"}`}>
            {formatNumber(card.actualConsumption, locale, 1)} {t(locale, "fuelLitersUnit")}
          </p>
        ) : card.health === "expiring" && days != null ? (
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_PILL.warning}`}>
            {tFormat(locale, "fcDaysLeft", { days: String(days) })}
          </span>
        ) : (
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_PILL[tone]}`}>
            {t(locale, FC_HEALTH_KEY[card.health])}
          </span>
        )}
      </div>

      {/* Полоса «факт / норма» — только у выданной карты с обоими числами. */}
      {progress != null && !dim && (
        <>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${over ? "bg-danger" : "bg-success"}`}
              style={{ width: `${Math.min(100, progress)}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {tFormat(locale, "fcNormLabel", {
                norm: formatNumber(card.consumption_norm ?? 0, locale, 1),
                month: card.actualMonth ? monthName(card.actualMonth, locale) : "",
              })}
            </span>
            {over && (
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${TONE_PILL.danger}`}>
                +{pct} %
              </span>
            )}
          </div>
        </>
      )}

      {/* Месячный лимит: счётчик за текущий месяц, обнуляется 1-го числа. */}
      {limitPct != null && !dim && (
        <p className={`mt-1.5 text-xs ${overLimit ? "font-medium text-danger" : "text-muted-foreground"}`}>
          {tFormat(locale, "fcLimitRow", {
            spent: formatNumber(card.spentThisMonth, locale, 0),
            limit: formatNumber(card.monthly_limit_liters ?? 0, locale, 0),
          })}
          {overLimit && ` · ${t(locale, "fcLimitOver")}`}
        </p>
      )}

      {/* Нет полосы — показываем срок (невыданная) или причину приглушения. */}
      {progress == null && (
        <p className="mt-2 text-xs text-muted-foreground">
          {dim
            ? t(locale, FC_HEALTH_KEY[card.health])
            : card.valid_until
              ? `${t(locale, "fcValidUntil")} ${formatDate(card.valid_until, null, locale)}`
              : t(locale, "fcNoConsumption")}
        </p>
      )}
    </Link>
  );
}
