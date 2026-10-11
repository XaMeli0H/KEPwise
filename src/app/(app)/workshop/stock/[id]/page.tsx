// Карточка позиции склада: остаток, приход/списание, журнал движений, правка.
// Склад общий на фирму (246); расход в ремонт показан ссылкой на ремонт и номером машины.
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { canWrite, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { isUuid } from "@/lib/fuel-audit/validate";
import { getStockItem } from "@/lib/workshop/query";
import { formatQty } from "@/lib/workshop/repair-ui";
import { isLowStock, isStockMismatch, lastReceiptPrice } from "@/lib/workshop/logic";
import { averagePrice, isFreeReceipt, isPurchase, itemFlow, priceDeltas, reversals } from "@/lib/workshop/purchases";
import { ReverseReceiptButton } from "@/components/workshop/reverse-receipt-button";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { MovementForm } from "@/components/workshop/movement-form";
import { ArchiveItemButton } from "@/components/workshop/archive-item-button";

/** « (2019–2022)», « (ab 2019)» — без года ограничение не показываем. */
function yearsSuffix(from?: number, to?: number): string {
  if (from == null && to == null) return "";
  if (from != null && to != null) return ` (${from}–${to})`;
  return from != null ? ` (${from}–)` : ` (–${to})`;
}

export default async function WorkshopStockItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  const { id } = await params;
  // Не uuid — базе не отдаём: 22P02 выглядел бы как сбой, а это «такой позиции нет».
  if (!isUuid(id)) notFound();
  // Право и позиция — одной волной; без права RLS вернёт null, решение ниже уведёт со страницы.
  const [rights, data] = await Promise.all([
    workshopPageRights(session),
    getStockItem(workshopCompanyId(session), id),
  ]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = rights.edit;
  // Право есть, а подписка в «только чтение»: форм нет — говорим почему (как в ремонтах).
  const readOnly = !canWrite(session);
  if (!data) notFound();
  const { item, balance, movements, models, suppliers, lastSupplier } = data;
  // Один журнал — два вопроса: «что пришло» (приходы без ремонта) и «куда ушло» (ремонты,
  // списания, возвраты). Сторно ошибочного прихода показано у самого прихода, не расходом.
  const reversedBy = reversals(movements);
  const receipts = movements.filter(isFreeReceipt);
  const validPurchases = receipts.filter((m) => isPurchase(m) && !reversedBy.has(m.id));
  const deltas = priceDeltas(validPurchases);
  const avgPrice = averagePrice(validPurchases);
  const lastPrice = lastReceiptPrice(movements);
  const outflow = movements.filter((m) => !isFreeReceipt(m) && !m.reverses_id);
  const flow = itemFlow(movements);
  const mismatch = isStockMismatch(balance);
  const low = mismatch || isLowStock(balance, Number(item.min_quantity));

  return (
    <div className="space-y-3">
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold">{item.name}</h1>
        <p className="text-sm text-muted-foreground">
          {t(locale, WS_CATEGORY_KEY[item.category])}
          {item.part_number && ` · ${item.part_number}`}
        </p>
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-end justify-between gap-2">
          <div>
            <p className="text-xs text-muted-foreground">{t(locale, "wsBalance")}</p>
            <p className={`text-3xl font-bold tabular-nums ${low ? "text-danger" : ""}`}>
              {/* До сотых: ремонт списывает 0,01 л, и остаток 0,7 л не должен печататься как «1». */}
              {formatQty(balance, locale)}{" "}
              <span className="text-base font-normal text-muted-foreground">
                {t(locale, WS_UNIT_KEY[item.unit])}
              </span>
            </p>
          </div>
          {Number(item.min_quantity) > 0 && (
            <p className={`text-sm ${low ? "font-medium text-danger" : "text-muted-foreground"}`}>
              {low ? t(locale, "wsLowStock") : t(locale, "wsMinQuantity")}:{" "}
              {formatQty(Number(item.min_quantity), locale)}
            </p>
          )}
        </div>
        {mismatch && (
          <div className="mt-2 rounded-xl bg-danger/10 p-3 text-sm text-danger">
            <p className="font-medium">{t(locale, "wsStockMismatch")}</p>
            <p className="text-xs">{t(locale, "wsStockMismatchHint")}</p>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {t(locale, "wsCompatibleModels")}:{" "}
          {item.compatible_models.length === 0
            ? t(locale, "wsAllModels")
            : item.compatible_models.map((m) => `${m.make} ${m.model}${yearsSuffix(m.year_from, m.year_to)}`).join(", ")}
        </p>
        {item.note && <p className="mt-1 text-xs text-muted-foreground">{item.note}</p>}
        {item.archived_at && (
          <p className="mt-2 text-xs font-medium text-warning">{t(locale, "archivedLabel")}</p>
        )}
      </div>

      {canEdit && !item.archived_at && (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">
            {t(locale, "wsMoveIn")} / {t(locale, "wsWriteOffTitle")}
          </p>
          <MovementForm
            itemId={item.id}
            unit={item.unit}
            orgToday={todayIn(session.organization.timezone)}
            suppliers={suppliers}
            lastSupplier={lastSupplier}
          />
          <p className="mt-2 text-xs text-muted-foreground">{t(locale, "wsMistakeHint")}</p>
        </div>
      )}

      {/* Закупки и остатки: что пришло, у кого и почём; ошибку отменяют кнопкой, журнал не правится. */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-medium">
            {t(locale, "wsReceipts")} · {receipts.filter((m) => !reversedBy.has(m.id)).length}
          </p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {lastPrice != null && `${t(locale, "wsLastPrice")}: ${formatNumber(lastPrice, locale, 2)} €`}
            {lastPrice != null && avgPrice != null && " · "}
            {avgPrice != null && `${t(locale, "wsAvgPrice")}: ${formatNumber(avgPrice, locale, 2)} €`}
          </p>
        </div>
        {receipts.length === 0 && <p className="text-sm text-muted-foreground">{t(locale, "wsNoPurchasesItem")}</p>}
        <ul className="divide-y divide-border">
          {receipts.map((m) => {
            const storno = reversedBy.get(m.id);
            const delta = storno ? undefined : deltas.get(m.id);
            const qty = `${formatQty(m.quantity, locale)} ${t(locale, WS_UNIT_KEY[item.unit])}`;
            return (
              <li key={m.id} className={`py-2 text-sm ${storno ? "opacity-70" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`font-medium ${storno ? "line-through" : ""}`}>
                      <span className="tabular-nums text-success">+{qty}</span>
                      {m.unit_price != null && (
                        <span className="tabular-nums text-muted-foreground"> × {formatNumber(m.unit_price, locale, 2)} €</span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(m.occurred_on, null, locale)}
                      {" · "}
                      {m.is_adjustment ? t(locale, "wsReceiptAdjustment") : m.supplier || t(locale, "wsSupplierNone")}
                      {m.authorName && ` · ${m.authorName}`}
                    </p>
                    {m.note && <p className="truncate text-xs text-muted-foreground/80">{m.note}</p>}
                    {storno && (
                      <p className="text-xs text-danger">
                        {tFormat(locale, "wsReversedInfo", {
                          date: formatDate(storno.occurred_on, null, locale),
                          reason: storno.reason,
                        })}
                        {storno.authorName && ` · ${storno.authorName}`}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`font-semibold tabular-nums ${storno ? "line-through" : ""}`}>
                      {m.unit_price == null
                        ? t(locale, "wsPriceNotSet")
                        : `${formatNumber(Math.round(m.quantity * m.unit_price * 100) / 100, locale, 2)} €`}
                    </p>
                    {delta && (
                      <p className={`text-xs tabular-nums ${delta.abs > 0 ? "text-danger" : "text-success"}`}>
                        {delta.abs > 0 ? "+" : "−"}
                        {formatNumber(Math.abs(delta.abs), locale, 2)} €
                        {delta.pct != null && Math.abs(delta.pct) >= 1 && ` (${delta.pct > 0 ? "+" : "−"}${formatNumber(Math.abs(delta.pct), locale, 0)} %)`}
                      </p>
                    )}
                  </div>
                </div>
                {canEdit && !storno && (
                  <div className="mt-1 flex flex-wrap justify-end">
                    <ReverseReceiptButton
                      movementId={m.id}
                      quantityLabel={qty}
                      shortfall={
                        balance - m.quantity < 0
                          ? `${formatQty(Math.round((balance - m.quantity) * 100) / 100, locale)} ${t(locale, WS_UNIT_KEY[item.unit])}`
                          : null
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Куда ушло: в какие ремонты и машины, что списано; возврат из ремонта — отдельной строкой. */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "wsFlowTitle")}</p>
        <dl className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
          {(
            [
              ["wsFlowPurchased", flow.purchased],
              ["wsFlowAdjusted", flow.adjusted],
              ["wsFlowToRepairs", flow.toRepairs],
              ["wsFlowWrittenOff", flow.writtenOff],
              ["wsBalance", flow.balance],
            ] as const
          ).map(([key, value]) => (
            <div key={key}>
              <dt className="text-muted-foreground">{t(locale, key)}</dt>
              <dd className="text-sm font-semibold tabular-nums">{formatQty(value, locale)}</dd>
            </div>
          ))}
        </dl>
        {outflow.length === 0 && <p className="text-sm text-muted-foreground">{t(locale, "wsFlowEmpty")}</p>}
        <ul className="divide-y divide-border">
          {outflow.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2 text-sm">
              <span
                className={`w-16 shrink-0 text-right font-semibold tabular-nums ${
                  m.kind === "in" ? "text-success" : "text-danger"
                }`}
              >
                {m.kind === "in" ? "+" : "−"}
                {formatQty(m.quantity, locale)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">
                  {formatDate(m.occurred_on, null, locale)}
                  {m.unit_price != null && ` · ${formatNumber(m.unit_price, locale, 2)} €`}
                  {m.vehicleLabel && ` · ${m.vehicleLabel}`}
                  {m.authorName && ` · ${m.authorName}`}
                </span>
                <span className="block text-xs">
                  {m.repair_part_id ? (
                    m.repairId ? (
                      <Link prefetch={false} href={`/workshop/repairs/${m.repairId}`} className="font-medium text-accent">
                        {t(locale, m.kind === "out" ? "wsMoveToRepair" : "wsMoveFromRepair")} ›
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        {t(locale, m.kind === "out" ? "wsMoveToRepair" : "wsMoveFromRepair")}
                      </span>
                    )
                  ) : (
                    <span className="text-muted-foreground">
                      {t(locale, "wsMoveFreeOut")}
                      {m.reason && `: ${m.reason}`}
                    </span>
                  )}
                </span>
                {m.note && <span className="block truncate text-xs text-muted-foreground/80">{m.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {canEdit && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {t(locale, "edit")}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3 space-y-3">
            <StockItemForm models={models} item={item} />
            <ArchiveItemButton itemId={item.id} archived={!!item.archived_at} />
          </div>
        </details>
      )}
    </div>
  );
}
