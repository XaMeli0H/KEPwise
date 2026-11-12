// Карточка заправки (спек § 7, экран 1): что это была за заправка, кто заправлялся и
// откуда взялась сумма.
//
// Порядок блоков — порядок вопросов: сколько литров и на сколько денег → чья карта,
// кто водитель, какая машина → соседние заправки той же карты (±3), где обычно и видно
// «две за десять минут» → действия.
//
// Чип «в этот день карта передана» (решение 17) стоит рядом с привязкой: передача
// действует с 00:00, и заправка в день передачи законно может относиться и к прежнему
// держателю — без этой пометки спорную строку не отличить от обычной.
import { isDocPriced, lineNet } from "@/lib/fuel-audit/line-net";
import Link from "next/link";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";
import { notFound, redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { getTransactionCard, getVehicleOptions } from "@/lib/fuel-audit/query";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { fillCardLocked, parseMonthKey } from "@/lib/fuel-audit/month-actions";
import { loadView } from "@/lib/fuel-audit/month-gate-server";
import { productLabelKey, productUnitKey, resolutionLabelKey } from "@/lib/fuel-audit/labels";
import { ProductBadge, productNeedsBadge } from "@/components/fuel-audit/product-badge";
import { needsBinding } from "@/lib/fuel-audit/audited";
import { TransactionList } from "@/components/fuel-audit/transaction-list";
import { TransactionActions } from "@/components/fuel-audit/transaction-actions";
import { stationLabel } from "@/lib/fuel-audit/station-name";
import { overrideNoteText } from "@/lib/fuel-audit/finding-details";

function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export default async function FuelTransactionCardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale: Locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const { id } = await params;
  const card = await getTransactionCard(session.organization.id, id);
  if (!card) notFound();

  const { tx, neighbours, handoverOnDay, voidedByName, overrideByName } = card;
  const voided = !!tx.voided_at;
  const canEdit = canEditModule(session, "fuel");
  const month = tx.occurred_local.slice(0, 7);
  // Одной волной: список машин нужен только форме привязки (аннулированную строку привязывать
  // нельзя), месяц заправки — единым загрузчиком, тем же, по которому решит сервер. В закрытом
  // месяце заправку не правят (сервер откажет) — вместо кнопок стоит причина и ссылка на
  // месяц. Решает ВЫЧИСЛЕННЫЙ статус (`fillCardLocked` → `fillGate`), а не один журнал: месяц,
  // закрытый по журналу, но с хвостами, сервер откроет сам, и кнопки у него есть; месяц до
  // начала аудита правится всегда. Месяц не прочитался — кнопки остаются: отказ даст сервер.
  // Гард права на топливо пройден выше — служебное чтение разрешено.
  const [vehicles, monthView] = canEdit && !voided
    ? await Promise.all([
        getVehicleOptions(session.organization.id, tx.occurred_local.slice(0, 10)),
        parseMonthKey(month) ? loadView(fuelOrgId(session as OrgSessionContext), tz, month) : Promise.resolve(null),
      ])
    : [[], null];
  const monthClosed = fillCardLocked(monthView);
  const resolutionKey = resolutionLabelKey(tx.resolution);
  const unit = t(locale, productUnitKey(tx.product));
  // Заданное или составленное имя (05.10): у станций без имени оно больше не пустое.
  const stationShort = stationLabel(tx.station);
  const stationRaw = tx.station?.name_raw ?? "";

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="page-title">{t(locale, "fuelTxCardTitle")}</h1>
        <p className="text-sm tabular-nums text-muted-foreground">{formatDateTime(tx.occurred_at, tz, locale)}</p>
      </div>

      {voided && (
        <div className="rounded-2xl border border-danger/40 bg-danger/10 p-3 text-sm">
          <p className="font-medium text-danger">{t(locale, "fuelTxVoided")}</p>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {formatDateTime(tx.voided_at, tz, locale)}
            {voidedByName ? ` · ${voidedByName}` : ""}
          </p>
          {tx.void_reason && <p className="mt-1">{tx.void_reason}</p>}
        </div>
      )}

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-3xl font-semibold tabular-nums">
              {formatNumber(tx.liters, locale, 1)}{" "}
              <span className="text-base font-normal text-muted-foreground">{unit}</span>
            </p>
            {productNeedsBadge(tx.product) ? (
              <ProductBadge
                product={tx.product}
                label={t(locale, productLabelKey(tx.product))}
                notAudited={t(locale, "fuelAdblueNotAudited")}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{t(locale, productLabelKey(tx.product))}</p>
            )}
          </div>
          <div className="shrink-0 text-right">
            {lineNet(tx) == null ? (
              <p className="text-base font-medium text-warning">{t(locale, "fuelNoPrice")}</p>
            ) : (
              <p className="text-2xl font-semibold tabular-nums">{formatNumber(lineNet(tx) as number, locale, 2)} €</p>
            )}
            <p className="text-xs text-muted-foreground">{t(locale, "fuelTotalNet")}</p>
          </div>
        </div>

        <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
          {/* Цены на колонке у строки из счёта нет вовсе (168) — строки в карточке
              тоже нет. Ноль здесь читался бы как «заправились бесплатно». */}
          {tx.pump_amount_gross !== null && (
            <Pair label={t(locale, "fuelTotalGrossPump")}>
              <span className="tabular-nums">{formatNumber(tx.pump_amount_gross, locale, 2)} €</span>
            </Pair>
          )}
          <Pair label={t(locale, "fuelTxNetPrice")}>
            {tx.net_price == null && isDocPriced(tx) ? (
              // Договорной цены нет, а сумму назвал счёт — это не «без цены».
              <span className="text-muted-foreground">{t(locale, "fuelPricedByInvoice")}</span>
            ) : tx.net_price == null ? (
              <span className="text-warning">
                {t(locale, "fuelNoPrice")}
                {canEdit && (
                  <>
                    {" "}
                    <Link href="/fuel/prices" className={actionChipClasses("ml-1 align-middle")}>
                      {t(locale, "fuelPricesOpen")} ›
                    </Link>
                  </>
                )}
              </span>
            ) : (
              <span className="tabular-nums">
                {formatNumber(tx.net_price, locale, 4)} €/{unit}
                {tx.price && (
                  <span className="text-muted-foreground">
                    {" · "}
                    {formatDate(tx.price.valid_from, null, locale)} – {formatDate(tx.price.valid_to, null, locale)}
                  </span>
                )}
              </span>
            )}
          </Pair>
          <Pair label={t(locale, "fuelStation")}>
            <span className="block">{stationShort || stationRaw}</span>
            {/* Полное имя из выписки — под коротким: по нему человек узнаёт строку в файле. */}
            {stationShort && stationRaw && stationShort !== stationRaw && (
              <span className="block text-xs leading-snug text-muted-foreground">{stationRaw}</span>
            )}
          </Pair>
        </dl>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <dl className="space-y-1.5 text-sm">
          <Pair label={t(locale, "fcNumber")}>
            <span className="tabular-nums">{tx.card_number_raw}</span>
          </Pair>
          <Pair label={t(locale, "driver")}>{tx.employee?.full_name ?? "—"}</Pair>
          <Pair label={t(locale, "vehicle")}>
            {tx.vehicle ? (
              // Номер по программе не показываем (07.10): водитель — строкой выше.
              <span className="font-semibold tracking-wide">{tx.vehicle.plate_number}</span>
            ) : (
              "—"
            )}
          </Pair>
        </dl>

        {(resolutionKey || handoverOnDay) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {resolutionKey && (
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  // AdBlue вне аудита (12.11): привязки не просит — без предупреждающего тона.
                  tx.resolution === "override" || !needsBinding(tx) ? "bg-muted text-muted-foreground" : "bg-warning/15 text-warning"
                }`}
              >
                {t(locale, resolutionKey)}
              </span>
            )}
            {handoverOnDay && (
              <span className="rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium text-warning">
                {t(locale, "fuelTxHandoverOnDay")}
              </span>
            )}
          </div>
        )}

        {tx.vehicle_override_id && tx.override_note && (
          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            {/* «Указать машину» в аудите без своих слов хранит ключ (`audit:assigned`) — подпись
                на языке экрана, а не служебная строка. */}
            {overrideNoteText(tx.override_note, (key) => t(locale, key))}
            {tx.override_at && (
              <span className="tabular-nums">
                {" · "}
                {formatDateTime(tx.override_at, tz, locale)}
              </span>
            )}
            {overrideByName ? ` · ${overrideByName}` : ""}
          </p>
        )}
      </section>

      {canEdit && !voided && !monthClosed && (
        <TransactionActions txId={tx.id} vehicles={vehicles} hasOverride={!!tx.vehicle_override_id} />
      )}
      {canEdit && !voided && monthClosed && (
        <div className="rounded-2xl bg-muted p-3 text-sm leading-snug text-muted-foreground">
          <p>{t(locale, "fuelTxMonthClosed")}</p>
          <p className={ACTION_ROW}>
            <Link href={`/fuel/audit/${month}`} className={actionChipClasses()}>
              {t(locale, "fuelTxOpenMonth")} ›
            </Link>
          </p>
        </div>
      )}

      {neighbours.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t(locale, "fuelTxNeighbours")}</h2>
          <TransactionList rows={neighbours} locale={locale} tz={tz} empty={t(locale, "nothingFound")} />
        </section>
      )}
    </div>
  );
}
