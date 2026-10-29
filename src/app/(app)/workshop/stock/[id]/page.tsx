// Карточка позиции склада: остаток, партии (279), приход/списание, закупки с меню «⋯»,
// «куда ушло» с составом по партиям, правка. Склад общий на фирму (246); расход в ремонт
// показан ссылкой на ремонт и номером машины.
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { canWrite, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { isUuid } from "@/lib/fuel-audit/validate";
import { getStockItem, type PartRef } from "@/lib/workshop/query";
import { formatQty } from "@/lib/workshop/repair-ui";
import { isLowStock, isStockMismatch, lastReceiptPrice } from "@/lib/workshop/logic";
import { averagePrice, isFreeReceipt, isPurchase, itemFlow, priceDeltas, reversals } from "@/lib/workshop/purchases";
import { liveLots, lotTakenSummary, lotUsage, stockValueFromLots } from "@/lib/workshop/lots";
import { segmentLabel } from "@/lib/workshop/segment-label";
import { PurchaseMenu } from "@/components/workshop/purchase-menu";
import { DeletePurchaseForm } from "@/components/workshop/delete-purchase-form";
import { PurchaseForm } from "@/components/workshop/purchase-form";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { MovementForm } from "@/components/workshop/movement-form";
import { ArchiveItemButton } from "@/components/workshop/archive-item-button";
import { DeleteStockItem } from "@/components/workshop/delete-stock-item";

/** « (2019–2022)», « (ab 2019)» — без года ограничение не показываем. */
function yearsSuffix(from?: number, to?: number): string {
  if (from == null && to == null) return "";
  if (from != null && to != null) return ` (${from}–${to})`;
  return from != null ? ` (${from}–)` : ` (–${to})`;
}

const one = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : undefined);

export default async function WorkshopStockItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string | string[]; delete?: string | string[] }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  const { id } = await params;
  // Не uuid — базе не отдаём: 22P02 выглядел бы как сбой, а это «такой позиции нет».
  if (!isUuid(id)) notFound();
  // Право, адрес и позиция — одной волной; без права RLS вернёт null, решение ниже уведёт со страницы.
  const [rights, rawSp, data] = await Promise.all([
    workshopPageRights(session),
    searchParams,
    getStockItem(workshopCompanyId(session), id),
  ]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = rights.edit;
  // Право есть, а подписка в «только чтение»: форм нет — говорим почему (как в ремонтах).
  const readOnly = !canWrite(session);
  if (!data) notFound();
  const { item, balance, movements, models, suppliers, lastSupplier, lots, takes, uncovered } = data;
  const unitLabel = t(locale, WS_UNIT_KEY[item.unit]);
  const money = (n: number) => `${formatNumber(n, locale, 2)} €`;
  const self = `/workshop/stock/${item.id}`;
  const editId = canEdit && !readOnly ? one(rawSp.edit) : undefined;
  const deleteId = canEdit && !readOnly ? one(rawSp.delete) : undefined;
  // Один журнал — два вопроса: «что пришло» (приходы без ремонта) и «куда ушло» (ремонты,
  // списания, возвраты). Сторно прихода показано у самого прихода, не расходом.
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
  // Партии с остатком — та, что уйдёт первой, сверху; остаток каждой — «осталось X из Y».
  const live = liveLots(lots);
  const lotsValue = stockValueFromLots(lots);
  const remainingOf = new Map(lots.map((l) => [l.id, l.remaining]));
  // «Из этой закупки уже списано …»: движение расхода → ремонт и машина.
  // Возвращённую из ремонта запчасть база не отвязывает — в предупреждение она не идёт.
  const returnedParts = new Set(movements.filter((m) => m.kind === "in" && m.repair_part_id).map((m) => m.repair_part_id as string));
  const partByMovement = new Map<string, PartRef>(
    movements
      .filter((m) => m.kind === "out" && m.repairId && m.repair_part_id && !returnedParts.has(m.repair_part_id))
      .map((m) => [m.id, { repairId: m.repairId as string, vehicleLabel: m.vehicleLabel, occurredOn: m.occurred_on }]),
  );
  const editTarget = editId ? receipts.find((m) => m.id === editId && !reversedBy.has(m.id)) : undefined;
  const takenOf = (lotId: string) => {
    const s = lotTakenSummary(lotId, takes, partByMovement);
    return s.quantity > 0 ? s : null;
  };
  const repairLabel = (r: PartRef) => `${r.vehicleLabel ?? t(locale, "wsMoveToRepair")} (${formatDate(r.occurredOn, null, locale)})`;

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
              <span className="text-base font-normal text-muted-foreground">{unitLabel}</span>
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
            {uncovered > 0 && (
              <p className="text-xs tabular-nums">{tFormat(locale, "wsLotsUncovered", { qty: `${formatQty(uncovered, locale)} ${unitLabel}` })}</p>
            )}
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

      {/* На складе по партиям (279): что лежит, с какой закупки и почём; первая уйдёт первой. */}
      {live.length > 0 && (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-sm font-medium">
              {t(locale, "wsLotsTitle")} · {live.length}
            </p>
            <p className="text-xs tabular-nums text-muted-foreground">
              {t(locale, "wsLotsValue")}: {money(lotsValue)}
            </p>
          </div>
          <ul className="divide-y divide-border">
            {live.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium tabular-nums">
                    {tFormat(locale, "wsLotLeft", { left: formatQty(l.remaining, locale), total: formatQty(l.quantity, locale) })} {unitLabel}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {formatDate(l.occurred_on, null, locale)}
                    {" · "}
                    {l.is_adjustment ? t(locale, "wsReceiptAdjustment") : l.supplier || t(locale, "wsSupplierNone")}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block font-semibold">{l.unit_price == null ? t(locale, "wsPriceNotSet") : money(l.remaining * l.unit_price)}</span>
                  {l.unit_price != null && <span className="block text-xs text-muted-foreground">× {formatNumber(l.unit_price, locale, 2)} €</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canEdit && !item.archived_at && !editTarget && (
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

      {editTarget && (
        <PurchaseForm
          sheet
          items={[]}
          orgToday={todayIn(session.organization.timezone)}
          suppliers={suppliers}
          closeHref={self}
          edit={{
            movementId: editTarget.id,
            itemName: item.name,
            unit: item.unit,
            quantity: editTarget.quantity,
            unitPrice: editTarget.unit_price,
            occurredOn: editTarget.occurred_on,
            supplier: editTarget.supplier,
            isAdjustment: editTarget.is_adjustment,
            note: editTarget.note,
            takenQty: takenOf(editTarget.id)?.quantity ?? 0,
            takenRepairs: (takenOf(editTarget.id)?.repairs ?? []).map(repairLabel),
          }}
        />
      )}

      {/* Закупки и остатки: что пришло, у кого и почём; ошибку правят или удаляют через «⋯», журнал не правится. */}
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
            const replaced = m.replacedOn;
            const delta = storno ? undefined : deltas.get(m.id);
            const qty = `${formatQty(m.quantity, locale)} ${unitLabel}`;
            const remaining = remainingOf.get(m.id) ?? m.quantity;
            const usage = lotUsage({ quantity: m.quantity, remaining });
            const taken = storno ? null : takenOf(m.id);
            return (
              <li key={m.id} className={`py-2 text-sm ${storno ? "opacity-70" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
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
                      {m.restoredOn && ` · ${tFormat(locale, "wsRestoredInfo", { date: formatDate(m.restoredOn, null, locale) })}`}
                      {!storno && usage !== "untouched" && (
                        <>
                          {" · "}
                          {usage === "exhausted"
                            ? t(locale, "wsLotAllUsed")
                            : tFormat(locale, "wsLotLeft", { left: formatQty(remaining, locale), total: formatQty(m.quantity, locale) })}
                        </>
                      )}
                    </p>
                    {m.note && <p className="truncate text-xs text-muted-foreground/80">{m.note}</p>}
                    {storno && replaced && (
                      <p className="text-xs text-muted-foreground">
                        {tFormat(locale, "wsReplacedInfo", { date: formatDate(replaced, null, locale) })}
                        {storno.authorName && ` · ${storno.authorName}`}
                      </p>
                    )}
                    {storno && !replaced && (
                      <p className="text-xs text-danger">
                        {tFormat(locale, "wsReversedInfo", {
                          date: formatDate(storno.occurred_on, null, locale),
                          reason: storno.reason,
                        })}
                        {storno.authorName && ` · ${storno.authorName}`}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-start gap-1">
                    <div className="text-right">
                      <p className={`font-semibold tabular-nums ${storno ? "line-through" : ""}`}>
                        {m.unit_price == null ? t(locale, "wsPriceNotSet") : money(Math.round(m.quantity * m.unit_price * 100) / 100)}
                      </p>
                      {delta && (
                        <p className={`text-xs tabular-nums ${delta.abs > 0 ? "text-danger" : "text-success"}`}>
                          {delta.abs > 0 ? "+" : "−"}
                          {formatNumber(Math.abs(delta.abs), locale, 2)} €
                          {delta.pct != null && Math.abs(delta.pct) >= 1 && ` (${delta.pct > 0 ? "+" : "−"}${formatNumber(Math.abs(delta.pct), locale, 0)} %)`}
                        </p>
                      )}
                    </div>
                    {canEdit && !storno && !readOnly && (
                      <PurchaseMenu editHref={`${self}?edit=${m.id}`} deleteHref={`${self}?delete=${m.id}`} />
                    )}
                  </div>
                </div>
                {deleteId === m.id && !storno && canEdit && (
                  <DeletePurchaseForm
                    movementId={m.id}
                    quantityLabel={qty}
                    taken={
                      taken
                        ? {
                            quantity: `${formatQty(taken.quantity, locale)} ${unitLabel}`,
                            repairs: taken.repairs.map((r) => ({ href: `/workshop/repairs/${r.repairId}`, label: repairLabel(r) })),
                          }
                        : null
                    }
                    closeHref={self}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Куда ушло: в какие ремонты и машины, что списано; возврат из ремонта — отдельной строкой; под строкой — из каких партий. */}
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
                {m.kind === "out" && m.segments.length > 0 && (
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    {m.segments.map((s) => segmentLabel(s, { tf: (k, v) => tFormat(locale, k, v), locale, unit: unitLabel })).join(" + ")}
                  </span>
                )}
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
            {/* «Удалить» — только при остатке 0 (29.10, решение владельца), под капотом архив;
                архивную позицию — вернуть. */}
            {item.archived_at ? (
              <ArchiveItemButton itemId={item.id} archived />
            ) : (
              <DeleteStockItem itemId={item.id} name={item.name} balance={balance} />
            )}
          </div>
        </details>
      )}
    </div>
  );
}
