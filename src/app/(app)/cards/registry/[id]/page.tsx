// Карточка топливной карты (решение владельца 27.09): шапка, держатель и лимит,
// заправки и одна лента «История» (передачи + просмотры PIN). Правка, PIN и
// статус — из меню «⋯» панелями (?edit=1, ?pin=1, ?status=1).
import { lineNet } from "@/lib/fuel-audit/line-net";
import { redirect, notFound } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, hasModuleEditRight, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { getCard, getCardMoveTargets, getTakenCardLabels, REFUEL_PREVIEW } from "@/lib/cards/query";
import { restorableLabel, VOID_BLOCK_KEY } from "@/lib/cards/corrections";
import { depotLabel } from "@/lib/auth/active-org";
import { CardMoveForm } from "@/components/cards/card-move-form";
import { CardVoidForm } from "@/components/cards/card-void-form";
import { daysUntilExpiry, limitProgress, limitTone } from "@/lib/cards/logic";
import { FC_HEALTH_KEY, FC_HEALTH_TONE, TONE_PILL, TONE_RAIL } from "@/lib/cards/labels";
import { CardForm } from "@/components/cards/card-form";
import Link from "next/link";
import { CARD_FUEL_KEY, cardBadgeVisible } from "@/lib/cards/units";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { ProductBadge } from "@/components/fuel-audit/product-badge";
import { CardPinBox } from "@/components/cards/card-pin-box";
import { CardStatusButtons } from "@/components/cards/card-status-buttons";
import { CardActionsMenu } from "@/components/cards/card-actions-menu";
import { CardHistoryList } from "@/components/cards/card-history-list";
import { CardSheet } from "@/components/cards/card-sheet";
import { CardRefuelsEmpty } from "@/components/fuel-audit/card-refuels-empty";
import { cardMenuMode } from "@/lib/cards/history";
import { stationLabel } from "@/lib/fuel-audit/station-name";
import { createClient } from "@/lib/supabase/server";
import { canEditCardsIn, cardOrgOf, cardsCompanyWide } from "@/lib/cards/scope-server";
import { scopeGrantsEdit } from "@/lib/auth/scope";

export default async function FuelCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string; pin?: string; status?: string; move?: string; void?: string; refuels?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Без права на топливо — сразу домой (`homePath`), как у списка и у истории карты. Раньше
  // вело на `/cards` → `/fuel/audit` → домой: четыре перехода подряд вместо одного, обход
  // страниц считал их петлёй (/qa 12.10).
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const today = todayIn(session.organization.timezone);

  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const base = `/cards/registry/${id}`;
  // Вся фирма (05.11): карта ищется среди локаций вида, дальше всё — от ЕЁ локации: чтение,
  // право на правку («Топливо: изменять» именно там), цели переноса.
  const cardOrg = await cardOrgOf(await createClient(), session, id);
  if (!cardOrg) notFound();
  const here = cardOrg === session.organization.id;
  const canEdit = here ? canEditModule(session, "fuel") : canEditCardsIn(session, cardOrg);
  const menu = cardMenuMode(canEdit, here ? hasModuleEditRight(session, "fuel") : scopeGrantsEdit(session, cardOrg, "fuel"));
  const place = cardsCompanyWide(session) && !here
    ? session.depots.find((d) => d.id === cardOrg)
    : undefined;
  // Куда переносить (198) — одной волной с карточкой: у одной локации это пустой список без запроса.
  const [data, moveTargets] = await Promise.all([
    getCard(cardOrg, id, today, tz),
    menu !== "menu"
      ? Promise.resolve([])
      // Поддержка платформы (01.10): членств в депо у провайдера нет, и список по ним был
      // пуст — пункт «Перенести» пропадал. В поддержке цель — любая локация компании, а
      // сессию на ней действие откроет само (`carrySupportSession`), как смена локации в шапке.
      : session.observerMode
        ? Promise.resolve(session.supportMode ? session.depots.filter((d) => d.id !== session.organization?.id) : [])
        : getCardMoveTargets(session.userId, cardOrg, session.depots),
  ]);
  if (!data) notFound();
  const { card, history, historyMore, hasPin, refuels: allRefuels, voidable, latestMove } = data;
  // Сразу — последние десять; «Показать все» (?refuels=all) открывает остальные (№626).
  const refuels = sp.refuels === "all" ? allRefuels : allRefuels.slice(0, REFUEL_PREVIEW);
  // Метки при переносе (QA 28.09, U4) — только когда открыта панель переноса: занята ли метка
  // карты в целевой локации (снимут) и можно ли вернуть снятую прошлым переносом.
  const moveOpen = menu === "menu" && sp.move === "1" && moveTargets.length > 0;
  const restorable = new Map(
    moveTargets.map((d) => [d.id, restorableLabel(latestMove, d.id, card.label)] as const),
  );
  const takenLabels = moveOpen
    ? await getTakenCardLabels(
        moveTargets.map((d) => d.id),
        [card.status !== "archived" ? (card.label ?? "") : "", ...[...restorable.values()].map((l) => l ?? "")],
      )
    : new Set<string>();
  const tone = FC_HEALTH_TONE[card.health];
  const days = daysUntilExpiry(card.valid_until, today);
  const limitPct = card.metricsApply ? limitProgress(card.spentInMonth, card.monthly_limit_liters) : null;
  const unit = card.unit;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{card.card_number}</h1>
          <p className="text-sm text-muted-foreground">
            {card.provider}
            {cardBadgeVisible(card.fuel_type) && ` · ${t(locale, CARD_FUEL_KEY[card.fuel_type])}`}
          </p>
          {/* Карта другой локации в «Hauptstandort» (05.11): где она числится. */}
          {place && (
            <p className="text-xs text-muted-foreground">
              {t(locale, "fcPlace")}: {depotLabel(place, t(locale, "depotHead"))}
            </p>
          )}
        </div>
        {menu === "menu" && <CardActionsMenu cardId={card.id} canMove={moveTargets.length > 0} />}
        {menu === "readOnly" && (
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            {t(locale, "fcReadOnly")}
          </span>
        )}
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
          // Выписки фирмы уже есть (в любой локации компании, 201) — «в них этой карты нет»,
          // а не «появятся, когда загрузишь»: второй раз грузить тот же файл незачем.
          <CardRefuelsEmpty orgId={session.organization.id} canEdit={canEdit} locale={locale} />
        ) : (
          <ul className="divide-y divide-border">
            {refuels.map((r) => {
              const row = (
                <>
                  <span className="min-w-0">
                    <span className={`block text-sm tabular-nums ${r.voided_at ? "line-through" : ""}`}>
                      {formatDateTime(r.occurred_at, tz, locale)}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[stationLabel(r.station), r.vehicle?.plate_number]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-sm font-semibold tabular-nums ${r.voided_at ? "line-through" : ""}`}>
                      {formatNumber(r.liters, locale, 1)} {t(locale, productUnitKey(r.product))}
                    </span>
                    <ProductBadge product={r.product} label={t(locale, productLabelKey(r.product))} />
                    {/* Без цены — не «ноль евро», а «ещё не посчитано». */}
                    {lineNet(r) == null ? (
                      <span className="block text-xs text-warning">{t(locale, "fuelNoPrice")}</span>
                    ) : (
                      <span className="block text-xs tabular-nums">{formatNumber(lineNet(r) as number, locale, 2)} €</span>
                    )}
                  </span>
                </>
              );
              // Топливо общее на фирму (230): карточка любой заправки открывается из любой
              // локации, а сама страница карты уже требует права «Топливо».
              return (
                <li key={r.id}>
                  <Link prefetch={false} href={`/fuel/transactions/${r.id}`} className={`flex items-start justify-between gap-3 py-2 ${r.voided_at ? "opacity-60" : ""}`}>
                    {row}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {refuels.length < allRefuels.length && (
          <p className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span>{tFormat(locale, "fcRefuelsShown", { shown: String(refuels.length), total: String(allRefuels.length) })}</span>
            <Link prefetch={false} scroll={false} href={`${base}?refuels=all`} className="text-sm font-medium text-accent">
              {t(locale, "fcRefuelsAll")} →
            </Link>
          </p>
        )}
      </div>

      {/* «История» одной лентой: передачи под подпись и просмотры PIN (решение
          владельца 27.09). Передачи оформляются только с реестра («Передача карт»),
          здесь — кто, когда и чьими подписями. Смен статуса в ленте нет: их пока
          не журналируют (qa/decisions.md). */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-medium">{t(locale, "vehicleHistory")}</p>
        <CardHistoryList
          events={history}
          locale={locale}
          tz={tz}
          voidableId={voidable?.id ?? null}
          voidHref={menu === "menu" && !voidable?.blocked ? `${base}?void=1` : null}
          voidBlockedNote={menu === "menu" && voidable?.blocked ? t(locale, VOID_BLOCK_KEY[voidable.blocked]) : null}
        />
        {historyMore && (
          <Link
            prefetch={false}
            href={`${base}/history`}
            className="mt-3 inline-block text-sm font-medium text-accent"
          >
            {t(locale, "fcHistoryAll")} →
          </Link>
        )}
      </div>

      {/* Панели меню «⋯» — только с правом записи; адрес без права ничего не открывает. */}
      {menu === "menu" && sp.edit === "1" && (
        <CardSheet title={t(locale, "edit")} basePath={base}>
          <CardForm card={card} returnTo={base} />
        </CardSheet>
      )}
      {menu === "menu" && sp.pin === "1" && (
        <CardSheet title={t(locale, "fcPin")} basePath={base}>
          <CardPinBox cardId={card.id} hasPin={hasPin} canEdit />
        </CardSheet>
      )}
      {menu === "menu" && sp.status === "1" && (
        <CardSheet title={t(locale, "changeStatus")} basePath={base}>
          <p className="mb-3 text-sm text-muted-foreground">
            {t(locale, "status")}: {t(locale, FC_HEALTH_KEY[card.health])}
          </p>
          <CardStatusButtons cardId={card.id} status={card.status} holderName={card.holderName} basePath={base} />
        </CardSheet>
      )}
      {moveOpen && (
        <CardSheet title={t(locale, "fcMoveToDepot")} basePath={base}>
          <CardMoveForm
            cardId={card.id}
            holderName={card.current_holder_id ? (card.holderName ?? "—") : null}
            cardLabel={card.status !== "archived" ? (card.label ?? "") : ""}
            targets={moveTargets.map((d) => {
              const back = restorable.get(d.id) ?? null;
              return {
                id: d.id,
                label: depotLabel(d, t(locale, "depotHead")),
                labelTaken: !!card.label && takenLabels.has(`${d.id}|${card.label}`),
                restoreLabel: back && !takenLabels.has(`${d.id}|${back}`) ? back : null,
              };
            })}
          />
        </CardSheet>
      )}
      {menu === "menu" && sp.void === "1" && voidable && (
        <CardSheet title={t(locale, "fcVoidHandover")} basePath={base}>
          {/* Прямой адрес ?void=1 к записи, которую отменить нельзя, — причина, а не форма. */}
          {voidable.blocked ? (
            <p className="text-sm text-muted-foreground">{t(locale, VOID_BLOCK_KEY[voidable.blocked])}</p>
          ) : (
            <CardVoidForm
              handover={voidable}
              basePath={base}
              dateLabel={formatDate(voidable.occurred_on, null, locale)}
            />
          )}
        </CardSheet>
      )}
    </div>
  );
}
