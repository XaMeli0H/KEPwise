// Карточка топливной карты: реквизиты и срок, передача под подпись, PIN
// с журналом просмотров, история передач, правка.
import { redirect, notFound } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { getCard } from "@/lib/cards/query";
import { daysUntilExpiry, limitProgress, limitTone } from "@/lib/cards/logic";
import { FC_HEALTH_KEY, FC_HEALTH_TONE, TONE_PILL, TONE_RAIL } from "@/lib/cards/labels";
import { CardForm } from "@/components/cards/card-form";
import Link from "next/link";
import { CARD_FUEL_KEY, cardBadgeVisible } from "@/lib/cards/units";
import { productUnitKey } from "@/lib/fuel-audit/labels";
import { CardPinBox } from "@/components/cards/card-pin-box";
import { CardStatusButtons } from "@/components/cards/card-status-buttons";

export default async function FuelCardPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect("/cards");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fuel");
  const tz = session.organization.timezone;
  const today = todayIn(session.organization.timezone);

  const { id } = await params;
  const data = await getCard(session.organization.id, id, today);
  if (!data) notFound();
  const { card, handovers, pinAccess, hasPin, refuels } = data;
  const tone = FC_HEALTH_TONE[card.health];
  const days = daysUntilExpiry(card.valid_until, today);
  const limitPct = card.metricsApply ? limitProgress(card.spentInMonth, card.monthly_limit_liters) : null;
  const unit = card.unit;
  const canHandOver = canEdit && card.status === "active";

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{card.card_number}</h1>
        <p className="text-sm text-muted-foreground">
          {card.provider}
          {cardBadgeVisible(card.fuel_type) && ` · ${t(locale, CARD_FUEL_KEY[card.fuel_type])}`}
        </p>
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t(locale, "fcHolder")}</p>
            <p className="text-lg font-semibold">{card.holderName ?? t(locale, "fcAtBase")}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_PILL[tone]}`}>
            {t(locale, FC_HEALTH_KEY[card.health])}
          </span>
        </div>
        {card.valid_until && (
          <p className="mt-2 text-xs text-muted-foreground">
            {t(locale, "fcValidUntil")} {formatDate(card.valid_until, null, locale)}
            {days != null && days >= 0 && ` · ${days} ${t(locale, "daysShort")}`}
          </p>
        )}
        {limitPct != null && (
          <>
            {/* Та же полоса, что в списке: только месячный лимит. */}
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full ${TONE_RAIL[limitTone(limitPct)]}`}
                style={{ width: `${Math.min(100, limitPct)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {tFormat(locale, "fcLimitRow", {
                spent: formatNumber(card.spentInMonth, locale, 0),
                limit: formatNumber(card.monthly_limit_liters ?? 0, locale, 0),
                unit: t(locale, unit.unit),
              })}
            </p>
          </>
        )}
        {card.note && <p className="mt-1 text-xs text-muted-foreground">{card.note}</p>}
      </div>

      {/* Заправки САМОЙ карты (спек § 7, экран 7). До выписок здесь стоял расход машины
          держателя — подмена: она отвечала за машину, а спрашивают про карту. Строка ведёт
          в карточку заправки: там цена, брутто по колонке и соседние заправки той же карты. */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "fuelTransactionsTitle")}</p>
        {refuels.length === 0 ? (
          <>
            <p className="text-sm text-muted-foreground">{t(locale, "fcNoRefuels")}</p>
            {canEdit && (
              <Link
                href="/fuel/transactions/import"
                className="mt-2 inline-block text-sm font-medium text-accent underline"
              >
                {t(locale, "fuelStatementUpload")}
              </Link>
            )}
          </>
        ) : (
          <ul className="divide-y divide-border">
            {refuels.map((r) => (
              <li key={r.id}>
                <Link prefetch={false}
                  href={`/fuel/transactions/${r.id}`}
                  className={`flex items-start justify-between gap-3 py-2 ${r.voided_at ? "opacity-60" : ""}`}
                >
                  <span className="min-w-0">
                    <span className={`block text-sm tabular-nums ${r.voided_at ? "line-through" : ""}`}>
                      {formatDateTime(r.occurred_at, tz, locale)}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[r.station?.short_name || r.station?.name_raw, r.vehicle?.plate_number]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-sm font-semibold tabular-nums ${r.voided_at ? "line-through" : ""}`}>
                      {formatNumber(r.liters, locale, 1)} {t(locale, productUnitKey(r.product))}
                    </span>
                    {/* Без цены — не «ноль евро», а «ещё не посчитано». */}
                    {r.net_amount == null ? (
                      <span className="block text-xs text-warning">{t(locale, "fuelNoPrice")}</span>
                    ) : (
                      <span className="block text-xs tabular-nums">{formatNumber(r.net_amount, locale, 2)} €</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Передачи делаются с реестра (меню «Передача карт»); отсюда — только
          ссылка на тот же экран с этой картой. Заблокированной/утерянной нет. */}
      {canHandOver && (
        <Link
          href={`/cards/handover?mode=${card.current_holder_id ? "return" : "issue"}&card=${card.id}`}
          className="flex items-center justify-center rounded-2xl bg-card p-4 text-sm font-medium shadow-sm hover:bg-muted"
        >
          {t(locale, "fcTransferThis")}
        </Link>
      )}

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "fcPin")}</p>
        <CardPinBox cardId={card.id} hasPin={hasPin} canEdit={canEdit} />
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "fcHandovers")}</p>
        {handovers.length === 0 && (
          <p className="text-sm text-muted-foreground">{t(locale, "fcNoHandovers")}</p>
        )}
        <ul className="divide-y divide-border">
          {handovers.map((h) => (
            <li key={h.id} className="flex items-center gap-3 py-2 text-sm">
              <span
                className={`shrink-0 text-xs font-medium ${h.action === "issued" ? "text-warning" : "text-success"}`}
              >
                {h.action === "issued" ? t(locale, "fcIssue") : t(locale, "fcReturn")}
              </span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                {formatDate(h.occurred_on, null, locale)}
                {h.employeeName && ` · ${h.employeeName}`}
                {/* Две подписи (181): водитель и кто выдал/принял; у старых строк — одна. */}
                {h.signature_path && ` · ✓ ${t(locale, "handoverRoleDriver")}`}
                {h.company_signature_path && ` · ✓ ${h.company_signer_name || t(locale, "handoverRoleCompany")}`}
                {/* У системной записи автора нет по устройству (161): показываем,
                    ЧТО её оформило, иначе на месте подписи было бы пустое место —
                    «неизвестно кто» в документе, который живёт 10 лет. */}
                {h.source === "system"
                  ? ` · ${t(locale, "cardHandoverBySystem")}`
                  : h.authorName && ` · ${h.authorName}`}
                {h.note && ` · ${h.note}`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <details className="group rounded-2xl bg-card p-4 shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {t(locale, "fcPinLog")} · {pinAccess.length}
          <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
        </summary>
        <div className="mt-2">
          {pinAccess.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(locale, "fcPinNoViews")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {pinAccess.map((a) => (
                <li key={a.id} className="py-1.5 text-xs text-muted-foreground">
                  {formatDateTime(a.occurred_at, tz, locale)}
                  {a.userName && ` · ${a.userName}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      {canEdit && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {t(locale, "edit")}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3 space-y-3">
            <CardForm card={card} />
            <CardStatusButtons cardId={card.id} status={card.status} />
          </div>
        </details>
      )}
    </div>
  );
}
