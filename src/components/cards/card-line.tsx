// Строка карты в реестре. Одна полоса — один смысл: она показывает ТОЛЬКО
// месячный лимит (0…100 % за месяц, обнуляется 1-го числа), поэтому её
// заполнение и цвет читаются однозначно. Отклонение факта от нормы — это
// отношение около 100 %, а не прогресс, поэтому живёт бейджем «+41 %» рядом
// с подписью нормы. Пилюля состояния появляется только когда есть проблема.
import Link from "next/link";
import { t, tFormat } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { daysUntilExpiry, limitProgress, limitTone } from "@/lib/cards/logic";
import { FC_HEALTH_KEY, FC_HEALTH_TONE, TONE_PILL, TONE_RAIL } from "@/lib/cards/labels";
import type { CardRow } from "@/lib/cards/query";
import { CARD_FUEL_KEY, cardBadgeVisible } from "@/lib/cards/units";
import { AppIcon } from "@/components/ui/app-icon";

/** Последние 4 знака номера отдельно — маска рисуется точками, как в макете. */
function tail(cardNumber: string): string {
  const clean = cardNumber.replace(/\s+/g, "");
  return clean.length <= 4 ? clean : clean.slice(-4);
}

export function CardLine({
  card,
  locale,
  today,
  consumptionNote = null,
  place = null,
}: {
  card: CardRow;
  locale: Locale;
  today: string;
  /**
   * «за сентябрь 2026» — когда расход посчитан НЕ за выбранный месяц: у текущего месяца
   * он берётся за последний завершённый (`getCards`). null — месяцы совпадают, подписи нет.
   */
  consumptionNote?: string | null;
  /** Локация карты в «Hauptstandort» (05.11), если это не головная; null — подписи нет. */
  place?: string | null;
}) {
  const dim = card.status === "blocked" || card.status === "lost" || card.status === "archived";
  // Вердикт посчитан слоем данных тем же порогом, что правило нормы в аудите (решение 32):
  // «+5 %» при допуске 15 % — не перерасход, и строку в красное не красим.
  const pct = card.overspendPct;
  const over = card.overspend;
  const days = daysUntilExpiry(card.valid_until, today);
  // AdBlue и карта не того рода топлива, что машина: цифр нет, полосу не рисуем.
  const limitPct = card.metricsApply ? limitProgress(card.spentInMonth, card.monthly_limit_liters) : null;
  const overLimit = limitPct != null && limitPct > 100;

  // Карта у водителя, а расход считается по машине. Если машина не закреплена,
  // говорим это прямо — иначе строка выглядит как необъяснимо пустая.
  const subtitle = card.holderName
    ? card.plateNumber
      ? `${card.plateNumber} · ${card.holderName}`
      : `${card.holderName} · ${t(locale, "fcNoVehicle")}`
    : t(locale, "fcNotIssued");

  return (
    <Link prefetch={false}
      href={`/cards/registry/${card.id}`}
      className={`block rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99] ${
        over && !dim ? "ring-1 ring-danger/50" : ""
      } ${dim ? "opacity-60" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            <span className="font-semibold">{card.provider}</span>
            <span className="ml-2 text-muted-foreground">••••</span>
            <span className="ml-1.5 font-semibold tabular-nums">{tail(card.card_number)}</span>
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>
          {place && (
            <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              <AppIcon name="pin" className="size-3 shrink-0" />
              {place}
            </span>
          )}
        </div>

        {/* Пометка топлива — только электро и AdBlue: дизель на 60 из 60 карт
            был бы шумом и топил бы настоящие пилюли. */}
        {cardBadgeVisible(card.fuel_type) && (
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              card.fuel_type === "electric" ? "bg-success/15 text-success" : "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300"
            }`}
          >
            {card.fuel_type === "electric" && <AppIcon name="zap" className="mr-0.5 inline size-3 -translate-y-px" />}
            {t(locale, CARD_FUEL_KEY[card.fuel_type])}
          </span>
        )}

        {/* Пилюля — только когда с картой что-то не так: «Активна» на каждой
            строке была бы шумом и топила бы настоящие проблемы. */}
        {card.health !== "ok" && (
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_PILL[FC_HEALTH_TONE[card.health]]}`}
          >
            {card.health === "expiring" && days != null
              ? tFormat(locale, "fcDaysLeft", { days: String(days) })
              : t(locale, FC_HEALTH_KEY[card.health])}
          </span>
        )}
      </div>

      {/* Месячный лимит: единственная полоса. Пустая при нуле — это честное
          состояние начала месяца, а не отсутствие данных. */}
      {limitPct != null && !dim && (
        <>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${TONE_RAIL[limitTone(limitPct)]}`}
              style={{ width: `${Math.min(100, limitPct)}%` }}
            />
          </div>
          <p className={`mt-2 text-xs ${overLimit ? "font-medium text-danger" : "text-muted-foreground"}`}>
            {tFormat(locale, "fcLimitRow", {
              spent: formatNumber(card.spentInMonth, locale, 0),
              limit: formatNumber(card.monthly_limit_liters ?? 0, locale, 0),
              unit: t(locale, card.unit.unit),
            })}
            {overLimit && ` · ${t(locale, "fcLimitOver")}`}
          </p>
        </>
      )}

      {/* Норма против факта — отношение, а не прогресс: число с бейджем.
          Месяц повторяем только когда он НЕ тот, что в переключателе сверху: расход
          незаконченного месяца считается за прошлый, и без подписи бейдж «+12 %»
          читался бы как расход текущего. С подписью строка переносится, а не режется. */}
      {!dim && card.metricsApply && (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className={`${consumptionNote ? "min-w-0" : "truncate"} text-xs text-muted-foreground`}>
            {card.norm != null && card.actualConsumption != null
              ? tFormat(locale, card.normSource === "vehicle" ? "fcNormVehicle" : "fcNormOnly", {
                  norm: formatNumber(card.norm, locale, 1),
                  unit: t(locale, card.unit.per100),
                })
              : t(locale, "fcNoNormData")}
            {consumptionNote && ` · ${consumptionNote}`}
          </span>
          {pct != null && (
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${
                over ? TONE_PILL.danger : pct > 0 ? TONE_PILL.warning : TONE_PILL.success
              }`}
            >
              {over ? "+" : ""}
              {pct} %
            </span>
          )}
        </div>
      )}

      {/* Срок — когда полосы нет: заблокированной или ещё не выданной карте
          важнее всего, до какого числа она вообще годна. */}
      {(dim || limitPct == null) && card.valid_until && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t(locale, "fcValidUntil")} {formatDate(card.valid_until, null, locale)}
        </p>
      )}
    </Link>
  );
}
